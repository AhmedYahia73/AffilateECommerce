import tls from "node:tls";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "../models/db";
import { affiliates, users } from "../models/schema";
import { BadRequest, ConflictError } from "../Errors";
import {
  getParentDomain,
  normalizeDomainName,
  validateCustomDomain,
  verifyDomainDns,
} from "./pleskService";
import { stripApiPrefix } from "../utils/subdomain";

type Affiliate = typeof affiliates.$inferSelect;

/** Host of the white-label domain, active or not. */
export function getDomainHost(affiliate: Affiliate): string | null {
  if (!affiliate.domain_type) return null;
  return affiliate.domain_type === "custom"
    ? affiliate.custom_domain
    : `${affiliate.subdomain}.${getParentDomain()}`;
}

/**
 * Checks a custom domain for an affiliate or for one of its stores. Returns the clean name.
 * A name under another affiliate's domain is refused: that affiliate's `*` DNS record already
 * points here, so the DNS check alone would accept it.
 */
export async function assertCustomDomainAvailable(
  rawDomain: string,
  ownAffiliateId?: string
): Promise<string> {
  if (/^[a-z]+:\/\//i.test(rawDomain.trim())) {
    throw new BadRequest("Custom domain must not include protocol (e.g. https://)");
  }
  const domain = normalizeDomainName(rawDomain);
  const invalid = validateCustomDomain(domain);
  if (invalid) throw new BadRequest(invalid);

  const bare = domain.replace(/^www\./, "");
  const variants = Array.from(new Set([domain, bare, `www.${bare}`]));
  const labels = bare.split(".");
  const parents = labels.slice(1, -1).map((_, index) => labels.slice(index + 1).join("."));

  const [[store], [affiliate]] = await Promise.all([
    db.select({ id: users.id }).from(users).where(inArray(users.custom_domain, variants)).limit(1),
    db
      .select({ id: affiliates.id })
      .from(affiliates)
      .where(
        and(
          inArray(affiliates.custom_domain, [...variants, ...parents]),
          ownAffiliateId ? ne(affiliates.id, ownAffiliateId) : undefined
        )
      )
      .limit(1),
  ]);
  if (store || affiliate) throw new ConflictError("Custom domain is already used");
  return domain;
}

/** The host and its store subdomains must both point at the platform. */
export async function isWildcardDnsReady(host: string): Promise<boolean> {
  const checks = await Promise.all([verifyDomainDns(host), verifyDomainDns(`dns-check.${host}`)]);
  return checks.every((check) => check.pointed);
}

/** Public address of a client store. */
export function getStoreUrl(store: typeof users.$inferSelect, affiliate: Affiliate): string {
  if (store.custom_domain && store.custom_domain_status === "active") {
    return `https://${store.custom_domain}`;
  }
  const host = affiliate.domain_status === "active" && affiliate.domain_ssl ? getDomainHost(affiliate) : null;
  return `https://${stripApiPrefix(store.subdomain)}.${host ?? getParentDomain()}`;
}

function hasValidCertificate(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 10_000 }, () => {
      resolve(socket.authorized);
      socket.destroy();
    });
    socket.on("timeout", () => {
      resolve(false);
      socket.destroy();
    });
    socket.on("error", () => resolve(false));
  });
}

/**
 * Turns `ssl` on when the host and its store subdomains really answer with a valid certificate.
 * `{store}.{host}` needs a wildcard certificate, which is issued on the server.
 */
export async function checkPendingDomainSsl(probe = hasValidCertificate): Promise<void> {
  const rows = await db
    .select()
    .from(affiliates)
    .where(and(eq(affiliates.domain_status, "active"), eq(affiliates.domain_ssl, false)));
  for (const affiliate of rows) {
    const host = getDomainHost(affiliate);
    if (!host || !(await probe(host)) || !(await probe(`ssl-check.${host}`))) continue;
    await db
      .update(affiliates)
      .set({ domain_ssl: true })
      .where(
        and(
          eq(affiliates.id, affiliate.id),
          // Skip it if the affiliate changed the domain during the check
          affiliate.domain_type === "custom"
            ? eq(affiliates.custom_domain, affiliate.custom_domain!)
            : and(isNull(affiliates.custom_domain), eq(affiliates.subdomain, affiliate.subdomain!))
        )
      );
  }
}

export function startDomainSslMonitor(): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    await checkPendingDomainSsl().catch((error) =>
      console.error("[Domain] SSL check failed:", error?.message || error)
    );
    running = false;
  };
  void run();
  setInterval(run, 10 * 60 * 1000).unref();
}

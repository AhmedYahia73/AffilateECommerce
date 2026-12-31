import { Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../models/db";
import { affiliates } from "../../models/schema";
import { AppError, BadRequest, ConflictError } from "../../Errors";
import {
  assertCustomDomainAvailable,
  getDomainHost,
  isWildcardDnsReady,
} from "../../services/domainService";
import {
  createCustomDomainWebsite,
  deleteCustomDomainWebsite,
  getServerDnsInfo,
  installDomainSsl,
} from "../../services/pleskService";
import { assertSubdomainAvailable } from "../../services/subdomainService";
import { SuccessResponse } from "../../utils/response";

type Affiliate = typeof affiliates.$inferSelect;

async function formatDomain(row: Affiliate) {
  if (!row.domain_type) {
    return {
      id: null,
      domainType: null,
      subdomain: null,
      customDomain: null,
      host: null,
      status: null,
      ssl: null,
      dnsRecords: null,
      createdAt: null,
    };
  }
  const isCustom = row.domain_type === "custom";
  const serverIp = isCustom ? (await getServerDnsInfo()).serverIp : "";
  return {
    id: row.id,
    domainType: row.domain_type,
    subdomain: isCustom ? null : row.subdomain,
    customDomain: isCustom ? row.custom_domain : null,
    host: row.domain_status === "active" ? getDomainHost(row) : null,
    status: row.domain_status,
    ssl: Boolean(row.domain_ssl),
    dnsRecords: isCustom
      ? [row.custom_domain, `*.${row.custom_domain}`].map((name) => ({ type: "A", name, value: serverIp }))
      : [],
    createdAt: row.domain_created_at,
  };
}

async function sendDomain(res: Response, affiliateId: string, statusCode: number) {
  const [row] = await db.select().from(affiliates).where(eq(affiliates.id, affiliateId)).limit(1);
  return SuccessResponse(res, await formatDomain(row), statusCode);
}

export async function getDomain(req: Request, res: Response) {
  return SuccessResponse(res, await formatDomain(req.affiliate!), 200);
}

export async function saveDomain(req: Request, res: Response) {
  const current = req.affiliate!;
  const { domainType } = req.body as { domainType: "subdomain" | "custom" };
  let values: Pick<Affiliate, "subdomain" | "custom_domain" | "domain_status">;

  if (domainType === "subdomain") {
    const isSame = current.domain_type === "subdomain" && current.subdomain === req.body.subdomain;
    if (isSame) return sendDomain(res, current.id, 200);
    values = {
      subdomain: await assertSubdomainAvailable(req.body.subdomain),
      custom_domain: null,
      domain_status: "active",
    };
  } else {
    const customDomain = await assertCustomDomainAvailable(req.body.customDomain, current.id);
    if (current.custom_domain === customDomain) return sendDomain(res, current.id, 200);
    values = { subdomain: null, custom_domain: customDomain, domain_status: "pending_dns" };
  }

  await db
    .update(affiliates)
    .set({
      ...values,
      domain_type: domainType,
      domain_ssl: false,
      domain_created_at: sql`CURRENT_TIMESTAMP`,
    })
    .where(eq(affiliates.id, current.id));

  // The site exists on the server only after the domain was verified
  if (current.custom_domain && current.domain_status === "active") {
    void deleteCustomDomainWebsite(current.custom_domain).catch((error) =>
      console.warn("[Domain] Old website was not removed:", error?.message || error)
    );
  }
  return sendDomain(res, current.id, 201);
}

export async function verifyDomain(req: Request, res: Response) {
  const current = req.affiliate!;
  if (current.domain_type !== "custom" || current.domain_status !== "pending_dns") {
    throw new ConflictError("Domain is not waiting for DNS");
  }
  const domain = current.custom_domain!;
  if (!(await isWildcardDnsReady(domain))) throw new BadRequest("DNS is not verified yet");

  try {
    await createCustomDomainWebsite(domain);
  } catch (error: any) {
    console.error("[Domain] Website creation failed:", error?.message || error);
    throw new AppError("The domain could not be added to the server. Try again later.", 502);
  }
  await db
    .update(affiliates)
    .set({ domain_status: "active" })
    .where(and(eq(affiliates.id, current.id), eq(affiliates.custom_domain, domain)));

  // Certificate of the host itself. `ssl` turns true later, when the store subdomains have one too
  void installDomainSsl(domain).catch((error) =>
    console.warn("[Domain] SSL was not issued:", error?.message || error)
  );
  return sendDomain(res, current.id, 200);
}

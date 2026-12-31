import { Request, Response } from "express";
import { and, desc, eq, inArray, isNotNull, isNull, like, ne, or, sql } from "drizzle-orm";
import { db } from "../../models/db";
import {
  affiliateStoreExtras,
  moduleExtras,
  orders,
  packages,
  userModuleExtraSubscriptions,
  userOrders,
  users,
  type UserOrderExtraItem,
} from "../../models/schema";
import { AppError, BadRequest, ConflictError, NotFound } from "../../Errors";
import { getAffiliatePrices } from "../../services/affiliatePriceService";
import { assertCustomDomainAvailable, getStoreUrl } from "../../services/domainService";
import { createCustomDomainWebsite, installDomainSsl, verifyDomainDns } from "../../services/pleskService";
import { assertSubdomainAvailable, checkAndPrepareSubdomain } from "../../services/subdomainService";
import { provisionTenantUser } from "../../services/tenantProvisionService";
import { cairoMonthRange, getCairoMonth, getCairoToday } from "../../utils/cairoMonth";
import { getLocalizedText, parseJsonIfNeeded } from "../../utils/localization";
import { getListParams } from "../../utils/pagination";
import { SuccessResponse } from "../../utils/response";
import { findSellableExtra, formatExtra } from "./catalog";

type Affiliate = NonNullable<Request["affiliate"]>;
type StoreRow = { user: typeof users.$inferSelect; pkg: typeof packages.$inferSelect | null };

const getLang = (req: Request) => (typeof req.query.lang === "string" ? req.query.lang : undefined);

/** POS keys of the super admin body. */
const POS_KEYS = ["pos", "supplier", "pos_override", "supplier_override", "module_package_id", "module_packages"];

const hasCustomDomain = (user: StoreRow["user"]) =>
  Boolean(user.custom_domain) && user.custom_domain_status !== "disabled";

/** Stores of this affiliate. A signup counts after the client verified the account. */
const ownStores = (affiliateId: string) =>
  and(eq(users.affiliate_id, affiliateId), isNotNull(users.affiliate_joined_at));

async function formatStores(rows: StoreRow[], affiliate: Affiliate, lang?: string) {
  if (rows.length === 0) return [];
  const { start, end } = cairoMonthRange(getCairoMonth());
  const inMonth = sql`UNIX_TIMESTAMP(${orders.createdAt}) >= ${start} and UNIX_TIMESTAMP(${orders.createdAt}) < ${end}`;
  const counts = await db
    .select({
      user_id: orders.user_id,
      total: sql<number>`count(*)`,
      month: sql<number>`sum(case when ${inMonth} then 1 else 0 end)`,
    })
    .from(orders)
    .where(
      inArray(
        orders.user_id,
        rows.map(({ user }) => user.id)
      )
    )
    .groupBy(orders.user_id);
  const countOf = new Map(counts.map((row) => [row.user_id, row]));

  return rows.map(({ user, pkg }) => {
    const isCustom = hasCustomDomain(user);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      source: user.affiliate_source,
      subdomain: user.subdomain,
      domainType: isCustom ? "custom" : "subdomain",
      customDomain: isCustom ? user.custom_domain : null,
      domainStatus: !isCustom || user.custom_domain_status === "active" ? "active" : "pending",
      storeUrl: getStoreUrl(user, affiliate),
      package: pkg ? { id: pkg.id, name: getLocalizedText(pkg.name, lang), sort: pkg.sort } : null,
      ordersCount: Number(countOf.get(user.id)?.total ?? 0),
      ordersThisMonth: Number(countOf.get(user.id)?.month ?? 0),
      joinedAt: user.affiliate_joined_at,
    };
  });
}

async function findStore(req: Request): Promise<StoreRow> {
  const [row] = await db
    .select({ user: users, pkg: packages })
    .from(users)
    .leftJoin(packages, eq(users.package_id, packages.id))
    .where(and(eq(users.id, req.params.id), ownStores(req.affiliate!.id)))
    .limit(1);
  if (!row) throw new NotFound("Store not found");
  return row;
}

export async function checkStoreSubdomain(req: Request, res: Response) {
  return SuccessResponse(res, await checkAndPrepareSubdomain(req.body.subdomain), 200);
}

export async function createStore(req: Request, res: Response) {
  const affiliate = req.affiliate!;
  const body = req.body;
  if (POS_KEYS.some((key) => (Array.isArray(body[key]) ? body[key].length > 0 : Boolean(body[key])))) {
    throw new BadRequest("POS is not available for affiliates");
  }

  const extras: { extra_id: string; billing_cycle: "once" | "monthly" | "yearly" }[] = [];
  for (const { extraId, billing } of body.extras ?? []) {
    const extra = await findSellableExtra(extraId);
    const price = { once: extra.price, monthly: extra.monthly_price, yearly: extra.yearly_price }[
      billing as "once" | "monthly" | "yearly"
    ];
    if ((billing === "once") !== Boolean(extra.is_once) || price === null) {
      throw new BadRequest("Billing is not available for this extra");
    }
    extras.push({ extra_id: extraId, billing_cycle: billing });
  }

  const subdomain = await assertSubdomainAvailable(body.subdomain);
  const customDomain =
    body.domainType === "custom" ? await assertCustomDomainAvailable(body.customDomain) : null;

  const result = await provisionTenantUser({
    name: body.name.trim(),
    // The store login compares the email as it was saved by the public signup
    email: body.email.trim(),
    phone: body.phone.trim(),
    password: body.password,
    sales_name: body.sales_name,
    subdomain,
    custom_domain: customDomain,
    affiliate_id: affiliate.id,
    extras,
  });

  return SuccessResponse(
    res,
    {
      message: "User and tenant schema created successfully",
      id: result.user.id,
      subdomain: result.subdomain,
      domainType: body.domainType,
      customDomain,
      domainStatus: customDomain ? "pending" : "active",
      packageSort: 1,
    },
    201
  );
}

export async function listStores(req: Request, res: Response) {
  const affiliate = req.affiliate!;
  const { page, limit, offset, search } = getListParams(req);
  const { domainType, domainStatus, source } = req.query as Record<string, string | undefined>;

  const isCustom = and(
    isNotNull(users.custom_domain),
    or(isNull(users.custom_domain_status), ne(users.custom_domain_status, "disabled"))
  )!;
  const isPending = and(
    isCustom,
    or(isNull(users.custom_domain_status), ne(users.custom_domain_status, "active"))
  )!;
  const where = and(
    ownStores(affiliate.id),
    source ? eq(users.affiliate_source, source as "affiliate" | "signup") : undefined,
    domainType ? (domainType === "custom" ? isCustom : sql`not ${isCustom}`) : undefined,
    domainStatus ? (domainStatus === "pending" ? isPending : sql`not ${isPending}`) : undefined,
    search
      ? or(
          like(users.name, `%${search}%`),
          like(users.email, `%${search}%`),
          like(users.phone, `%${search}%`),
          like(users.subdomain, `%${search}%`)
        )
      : undefined
  );

  const [[count], rows] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(users).where(where),
    db
      .select({ user: users, pkg: packages })
      .from(users)
      .leftJoin(packages, eq(users.package_id, packages.id))
      .where(where)
      .orderBy(desc(users.affiliate_joined_at))
      .limit(limit)
      .offset(offset),
  ]);
  return SuccessResponse(
    res,
    {
      items: await formatStores(rows, affiliate, getLang(req)),
      page,
      limit,
      total: Number(count?.total || 0),
    },
    200
  );
}

/** Extras chosen when the store was created, with their payment state. */
async function getStoreExtras(userId: string, affiliateId: string, lang?: string) {
  const [chosen, subscriptions, pendingOrders, prices] = await Promise.all([
    db
      .select({ item: affiliateStoreExtras, extra: moduleExtras })
      .from(affiliateStoreExtras)
      .innerJoin(moduleExtras, eq(affiliateStoreExtras.extra_id, moduleExtras.id))
      .where(eq(affiliateStoreExtras.user_id, userId)),
    db.select().from(userModuleExtraSubscriptions).where(eq(userModuleExtraSubscriptions.user_id, userId)),
    db
      .select({ extras: userOrders.extras_snapshot })
      .from(userOrders)
      .where(and(eq(userOrders.user_id, userId), eq(userOrders.status, "pending"))),
    getAffiliatePrices(affiliateId, "extra"),
  ]);
  const today = getCairoToday();
  const waiting = new Set(
    pendingOrders.flatMap((order) =>
      ((parseJsonIfNeeded(order.extras) ?? []) as UserOrderExtraItem[]).map((extra) => extra.id)
    )
  );

  return chosen.map(({ item, extra }) => {
    const bought = subscriptions.filter((sub) => sub.extra_id === extra.id);
    const isActive = bought.some(
      (sub) => sub.status === "active" && (!sub.end_date || sub.end_date >= today)
    );
    let paymentStatus: "unpaid" | "pending" | "active" | "expired" = "unpaid";
    if (isActive) paymentStatus = "active";
    else if (waiting.has(extra.id)) paymentStatus = "pending";
    else if (bought.length > 0) paymentStatus = "expired";
    return { ...formatExtra(extra, prices.get(extra.id), lang), billing: item.billing_cycle, paymentStatus };
  });
}

export async function getStoreById(req: Request, res: Response) {
  const row = await findStore(req);
  const lang = getLang(req);
  const [[store], extras] = await Promise.all([
    formatStores([row], req.affiliate!, lang),
    getStoreExtras(row.user.id, req.affiliate!.id, lang),
  ]);
  return SuccessResponse(
    res,
    { ...store, orders_from: row.user.orders_from, orders_to: row.user.orders_to, extras },
    200
  );
}

export async function verifyStoreDomain(req: Request, res: Response) {
  const { user } = await findStore(req);
  if (!hasCustomDomain(user)) throw new BadRequest("Store does not have a custom domain");
  if (user.custom_domain_status === "active") throw new ConflictError("Domain is already active");

  const domain = user.custom_domain!;
  if (!(await verifyDomainDns(domain)).pointed) throw new BadRequest("DNS is not verified yet");
  try {
    await createCustomDomainWebsite(domain);
  } catch (error: any) {
    console.error("[Domain] Website creation failed:", error?.message || error);
    throw new AppError("The domain could not be added to the server. Try again later.", 502);
  }
  const sameDomain = and(eq(users.id, user.id), eq(users.custom_domain, domain));
  await db
    .update(users)
    .set({ custom_domain_status: "active", custom_domain_verified_at: sql`CURRENT_TIMESTAMP` })
    .where(sameDomain);

  void installDomainSsl(domain)
    .then(() => db.update(users).set({ custom_domain_ssl: true }).where(sameDomain))
    .catch((error) => console.warn("[Domain] SSL was not issued:", error?.message || error));

  return SuccessResponse(
    res,
    { message: "Domain verified successfully", customDomain: domain, domainStatus: "active" },
    200
  );
}

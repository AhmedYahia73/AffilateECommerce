import { Request, Response } from "express";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../../models/db";
import { moduleExtras, packages, type affiliatePrices } from "../../models/schema";
import { BadRequest, NotFound } from "../../Errors";
import {
  effectivePrice,
  getAffiliatePrices,
  saveAffiliatePrice,
  type PriceColumns,
} from "../../services/affiliatePriceService";
import { getLocalizedText, parseJsonIfNeeded } from "../../utils/localization";
import { getListParams } from "../../utils/pagination";
import { SuccessResponse } from "../../utils/response";

type PriceRow = typeof affiliatePrices.$inferSelect;

const getLang = (req: Request) => (typeof req.query.lang === "string" ? req.query.lang : undefined);

function formatPackage(row: typeof packages.$inferSelect, price: PriceRow | undefined, lang?: string) {
  return {
    ...row,
    name: getLocalizedText(row.name, lang),
    names: parseJsonIfNeeded(row.name),
    affiliatePrice: effectivePrice(row.price, price?.price),
  };
}

export function formatExtra(
  row: typeof moduleExtras.$inferSelect,
  price: PriceRow | undefined,
  lang?: string
) {
  const toNumber = (value: string | null) => (value === null ? null : Number(value));
  const once = row.is_once ? row.price : null;
  const monthly = row.is_once ? null : row.monthly_price;
  const yearly = row.is_once ? null : row.yearly_price;
  return {
    id: row.id,
    name: getLocalizedText(row.name, lang),
    names: parseJsonIfNeeded(row.name),
    description: row.description ? getLocalizedText(row.description, lang) : null,
    descriptions: parseJsonIfNeeded(row.description),
    is_once: Boolean(row.is_once),
    price: toNumber(once),
    monthly_price: toNumber(monthly),
    yearly_price: toNumber(yearly),
    status: Boolean(row.status),
    sort: row.sort,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    affiliatePrice: effectivePrice(once, price?.price),
    affiliateMonthlyPrice: effectivePrice(monthly, price?.monthly_price),
    affiliateYearlyPrice: effectivePrice(yearly, price?.yearly_price),
  };
}

/** `null` removes the affiliate price. Any other value must be above the platform price. */
function checkPrice(sent: unknown, platform: string | null): string | null {
  if (sent === null) return null;
  if (platform === null) throw new BadRequest("This price is not available for this item");
  if (Number(sent) <= Number(platform)) {
    throw new BadRequest("Affiliate price must be greater than the platform price");
  }
  return Number(sent).toFixed(2);
}

export async function listPackages(req: Request, res: Response) {
  const { page, limit, offset, search } = getListParams(req);
  const where = search ? sql`CAST(${packages.name} AS CHAR) LIKE ${`%${search}%`}` : undefined;
  const [[count], rows, prices] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(packages).where(where),
    db.select().from(packages).where(where).orderBy(asc(packages.sort)).limit(limit).offset(offset),
    getAffiliatePrices(req.affiliate!.id, "package"),
  ]);
  return SuccessResponse(
    res,
    {
      items: rows.map((row) => formatPackage(row, prices.get(row.id), getLang(req))),
      page,
      limit,
      total: Number(count?.total || 0),
    },
    200
  );
}

export async function updatePackagePrice(req: Request, res: Response) {
  const [pkg] = await db.select().from(packages).where(eq(packages.id, req.params.id)).limit(1);
  if (!pkg) throw new NotFound("Package not found");
  const affiliateId = req.affiliate!.id;
  await saveAffiliatePrice(affiliateId, "package", pkg.id, {
    price: checkPrice(req.body.affiliatePrice, pkg.price),
  });
  const prices = await getAffiliatePrices(affiliateId, "package");
  return SuccessResponse(res, formatPackage(pkg, prices.get(pkg.id), getLang(req)), 200);
}

export async function listExtras(req: Request, res: Response) {
  const { page, limit, offset, search } = getListParams(req);
  const where = and(
    eq(moduleExtras.status, true),
    eq(moduleExtras.pos, false),
    search ? sql`CAST(${moduleExtras.name} AS CHAR) LIKE ${`%${search}%`}` : undefined
  );
  const [[count], rows, prices] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(moduleExtras).where(where),
    db.select().from(moduleExtras).where(where).orderBy(asc(moduleExtras.sort)).limit(limit).offset(offset),
    getAffiliatePrices(req.affiliate!.id, "extra"),
  ]);
  return SuccessResponse(
    res,
    {
      items: rows.map((row) => formatExtra(row, prices.get(row.id), getLang(req))),
      page,
      limit,
      total: Number(count?.total || 0),
    },
    200
  );
}

/** An extra the affiliate may sell: 404 when it is missing or off, 400 when it belongs to the POS. */
export async function findSellableExtra(id: string) {
  const [extra] = await db.select().from(moduleExtras).where(eq(moduleExtras.id, id)).limit(1);
  if (extra?.pos) throw new BadRequest("POS is not available for affiliates");
  if (!extra || !extra.status) throw new NotFound("Extra not found");
  return extra;
}

export async function getExtraById(req: Request, res: Response) {
  const [extra] = await db
    .select()
    .from(moduleExtras)
    .where(
      and(eq(moduleExtras.id, req.params.id), eq(moduleExtras.status, true), eq(moduleExtras.pos, false))
    )
    .limit(1);
  if (!extra) throw new NotFound("Extra not found");
  const prices = await getAffiliatePrices(req.affiliate!.id, "extra");
  return SuccessResponse(res, formatExtra(extra, prices.get(extra.id), getLang(req)), 200);
}

export async function updateExtraPrice(req: Request, res: Response) {
  const extra = await findSellableExtra(req.params.id);
  const affiliateId = req.affiliate!.id;
  const fields = [
    { sent: req.body.affiliatePrice, column: "price", matches: extra.is_once },
    { sent: req.body.affiliateMonthlyPrice, column: "monthly_price", matches: !extra.is_once },
    { sent: req.body.affiliateYearlyPrice, column: "yearly_price", matches: !extra.is_once },
  ] as const;

  const changes: PriceColumns = {};
  for (const { sent, column, matches } of fields) {
    if (sent === undefined || (sent === null && !matches)) continue;
    changes[column] = checkPrice(sent, matches ? extra[column] : null);
  }
  await saveAffiliatePrice(affiliateId, "extra", extra.id, changes);

  const prices = await getAffiliatePrices(affiliateId, "extra");
  return SuccessResponse(res, formatExtra(extra, prices.get(extra.id), getLang(req)), 200);
}

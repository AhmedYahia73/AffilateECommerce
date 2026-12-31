import { and, eq } from "drizzle-orm";
import { db } from "../models/db";
import { affiliatePrices } from "../models/schema";

type PriceRow = typeof affiliatePrices.$inferSelect;
export type PriceColumns = Partial<Record<"price" | "monthly_price" | "yearly_price", string | null>>;

export async function getAffiliatePrices(affiliateId: string, itemType: PriceRow["item_type"]) {
  const rows = await db
    .select()
    .from(affiliatePrices)
    .where(and(eq(affiliatePrices.affiliate_id, affiliateId), eq(affiliatePrices.item_type, itemType)));
  return new Map(rows.map((row) => [row.item_id, row]));
}

/** The affiliate price counts only while it is above the platform price. */
export function effectivePrice(platform: string | null, affiliate?: string | null): string | null {
  if (platform === null) return null;
  return Number(affiliate ?? 0) > Number(platform) ? Number(affiliate).toFixed(2) : Number(platform).toFixed(2);
}

export async function saveAffiliatePrice(
  affiliateId: string,
  itemType: PriceRow["item_type"],
  itemId: string,
  prices: PriceColumns
): Promise<void> {
  if (Object.keys(prices).length === 0) return;
  await db
    .insert(affiliatePrices)
    .values({ affiliate_id: affiliateId, item_type: itemType, item_id: itemId, ...prices })
    .onDuplicateKeyUpdate({ set: prices });
}

// Reads only. ECommerce records and credits the profit when a payment is accepted.
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../models/db";
import {
  affiliatePayouts,
  affiliateProfits,
  orders,
  settings,
  users,
} from "../models/schema";
import { cairoMonthRange, getCairoMonth } from "../utils/cairoMonth";

export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbExecutor = typeof db | DbTransaction;

export async function getProfitSettings(executor: DbExecutor = db) {
  const [row] = await executor.select().from(settings).limit(1);
  return {
    minOrders: row?.minOrdersPerWebsitePerMonth ?? 10,
    minClients: row?.minClientsPerMonth ?? 1,
    percentage: Number(row?.profitPercentage ?? 0),
  };
}

/**
 * Counts, for each affiliate, the clients who joined in `month` and reached the order target
 * in the same month. Uses UNIX_TIMESTAMP so the result does not depend on the MySQL time zone.
 */
export async function countQualifiedClients(
  affiliateIds: string[],
  month: string,
  minOrders: number
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (affiliateIds.length === 0) return result;
  const { start, end } = cairoMonthRange(month);

  const clients = await db
    .select({
      affiliate_id: users.affiliate_id,
      orders: sql<number>`count(${orders.id})`,
    })
    .from(users)
    .leftJoin(
      orders,
      and(
        eq(orders.user_id, users.id),
        sql`UNIX_TIMESTAMP(${orders.createdAt}) >= ${start}`,
        sql`UNIX_TIMESTAMP(${orders.createdAt}) < ${end}`
      )
    )
    .where(
      and(
        inArray(users.affiliate_id, affiliateIds),
        sql`UNIX_TIMESTAMP(${users.affiliate_joined_at}) >= ${start}`,
        sql`UNIX_TIMESTAMP(${users.affiliate_joined_at}) < ${end}`
      )
    )
    .groupBy(users.id, users.affiliate_id);

  for (const client of clients) {
    if (client.affiliate_id && Number(client.orders) >= minOrders) {
      result.set(client.affiliate_id, (result.get(client.affiliate_id) ?? 0) + 1);
    }
  }
  return result;
}

/** Monthly targets and how far this affiliate is from them. */
export async function getMonthlyTarget(affiliateId: string, month: string = getCairoMonth()) {
  const settingsRow = await getProfitSettings();
  const counts = await countQualifiedClients([affiliateId], month, settingsRow.minOrders);
  const qualified = counts.get(affiliateId) ?? 0;
  return { ...settingsRow, qualified, active: qualified >= settingsRow.minClients };
}

/** Wallet of the affiliate. It is computed from the profit and payout rows, never stored. */
export async function getAffiliateWallet(affiliateId: string, executor: DbExecutor = db) {
  const [credited] = await executor
    .select({ total: sql<string>`coalesce(sum(${affiliateProfits.profit}), 0)` })
    .from(affiliateProfits)
    .where(
      and(eq(affiliateProfits.affiliate_id, affiliateId), eq(affiliateProfits.status, "credited"))
    );
  const payouts = await executor
    .select({
      status: affiliatePayouts.status,
      total: sql<string>`coalesce(sum(${affiliatePayouts.amount}), 0)`,
    })
    .from(affiliatePayouts)
    .where(eq(affiliatePayouts.affiliate_id, affiliateId))
    .groupBy(affiliatePayouts.status);

  const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
  const totalOf = (status: string) => cents(payouts.find((p) => p.status === status)?.total);
  const balance = cents(credited?.total) - totalOf("accepted");
  const pendingPayout = totalOf("pending");
  return {
    balance: balance / 100,
    pendingPayout: pendingPayout / 100,
    available: (balance - pendingPayout) / 100,
  };
}

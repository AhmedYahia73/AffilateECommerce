import { Request, Response } from "express";
import { and, desc, eq, isNotNull, like, sql, type AnyColumn } from "drizzle-orm";
import { db } from "../../models/db";
import {
  affiliatePayouts,
  affiliateProfits,
  affiliates,
  orders,
  payoutMethods,
  users,
  type PayoutMethodInput,
} from "../../models/schema";
import { BadRequest, NotFound } from "../../Errors";
import { getAffiliateWallet, getMonthlyTarget } from "../../services/affiliateProfitService";
import { cairoDateRange, getCairoMonth } from "../../utils/cairoMonth";
import { parseJsonIfNeeded } from "../../utils/localization";
import { getListParams } from "../../utils/pagination";
import { SuccessResponse } from "../../utils/response";

/** Dates of the query are Cairo dates. */
function inDateRange(column: AnyColumn, req: Request) {
  const { from, to } = req.query as { from?: string; to?: string };
  const { start, end } = cairoDateRange(from, to);
  return and(
    start !== undefined ? sql`UNIX_TIMESTAMP(${column}) >= ${start}` : undefined,
    end !== undefined ? sql`UNIX_TIMESTAMP(${column}) < ${end}` : undefined
  );
}

export async function getInsights(req: Request, res: Response) {
  const affiliateId = req.affiliate!.id;
  const sumProfit = sql<string>`coalesce(sum(${affiliateProfits.profit}), 0)`;

  const [[stores], [orderCount], [credited], [pending], [payouts], wallet, target] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)` })
      .from(users)
      .where(and(eq(users.affiliate_id, affiliateId), isNotNull(users.affiliate_joined_at))),
    db
      .select({ total: sql<number>`count(*)` })
      .from(orders)
      .innerJoin(users, eq(orders.user_id, users.id))
      .where(and(eq(users.affiliate_id, affiliateId), inDateRange(orders.createdAt, req))),
    db
      .select({ total: sumProfit })
      .from(affiliateProfits)
      .where(
        and(
          eq(affiliateProfits.affiliate_id, affiliateId),
          eq(affiliateProfits.status, "credited"),
          inDateRange(affiliateProfits.credited_at, req)
        )
      ),
    db
      .select({ total: sumProfit })
      .from(affiliateProfits)
      .where(
        and(
          eq(affiliateProfits.affiliate_id, affiliateId),
          eq(affiliateProfits.status, "pending"),
          eq(affiliateProfits.month, getCairoMonth())
        )
      ),
    db
      .select({ total: sql<string>`coalesce(sum(${affiliatePayouts.amount}), 0)` })
      .from(affiliatePayouts)
      .where(
        and(
          eq(affiliatePayouts.affiliate_id, affiliateId),
          eq(affiliatePayouts.status, "accepted"),
          inDateRange(affiliatePayouts.decided_at, req)
        )
      ),
    getAffiliateWallet(affiliateId),
    getMonthlyTarget(affiliateId),
  ]);

  return SuccessResponse(
    res,
    {
      totalWebsites: Number(stores?.total || 0),
      totalOrders: Number(orderCount?.total || 0),
      totalProfit: Number(credited?.total || 0),
      pendingProfit: Number(pending?.total || 0),
      payoutCash: Number(payouts?.total || 0),
      currentBalance: wallet.balance,
      profitActive: target.active,
    },
    200
  );
}

export async function getProfitSettingsForAffiliate(req: Request, res: Response) {
  const target = await getMonthlyTarget(req.affiliate!.id);
  return SuccessResponse(
    res,
    {
      minOrdersPerWebsitePerMonth: target.minOrders,
      minClientsPerMonth: target.minClients,
      profitPercentage: target.percentage,
      qualifiedClientsThisMonth: target.qualified,
      profitActive: target.active,
    },
    200
  );
}

export async function listProfits(req: Request, res: Response) {
  const { page, limit, offset, search } = getListParams(req);
  const { status, storeId } = req.query as Record<string, string | undefined>;
  const where = and(
    eq(affiliateProfits.affiliate_id, req.affiliate!.id),
    status ? eq(affiliateProfits.status, status as "pending" | "credited" | "expired") : undefined,
    storeId ? eq(affiliateProfits.user_id, storeId) : undefined,
    search ? like(affiliateProfits.client_name, `%${search}%`) : undefined,
    inDateRange(affiliateProfits.createdAt, req)
  );
  const [[count], rows] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(affiliateProfits).where(where),
    db
      .select()
      .from(affiliateProfits)
      .where(where)
      .orderBy(desc(affiliateProfits.createdAt))
      .limit(limit)
      .offset(offset),
  ]);
  return SuccessResponse(
    res,
    {
      items: rows.map((row) => ({
        id: row.id,
        storeId: row.user_id,
        clientName: row.client_name,
        orderType: row.order_type,
        orderId: row.user_order_id,
        platformPrice: Number(row.platform_price),
        affiliatePrice: Number(row.affiliate_price),
        profitPercentage: Number(row.profit_percentage),
        percentageProfit: Number(row.percentage_profit),
        markupProfit: Number(row.markup_profit),
        profit: Number(row.profit),
        month: row.month,
        status: row.status,
        createdAt: row.createdAt,
        creditedAt: row.credited_at,
      })),
      page,
      limit,
      total: Number(count?.total || 0),
    },
    200
  );
}

export async function getWallet(req: Request, res: Response) {
  return SuccessResponse(res, await getAffiliateWallet(req.affiliate!.id), 200);
}

export async function listPayoutMethods(req: Request, res: Response) {
  const { page, limit, offset, search } = getListParams(req);
  const where = and(
    eq(payoutMethods.status, "active"),
    search ? like(payoutMethods.name, `%${search}%`) : undefined
  );
  const [[count], rows] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(payoutMethods).where(where),
    db
      .select()
      .from(payoutMethods)
      .where(where)
      .orderBy(desc(payoutMethods.createdAt))
      .limit(limit)
      .offset(offset),
  ]);
  return SuccessResponse(
    res,
    {
      items: rows.map((row) => ({ id: row.id, name: row.name, inputs: parseJsonIfNeeded(row.inputs) })),
      page,
      limit,
      total: Number(count?.total || 0),
    },
    200
  );
}

/** Keeps only the inputs of the method, and checks the required ones. */
function readInputs(defined: PayoutMethodInput[], sent: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const input of defined) {
    const raw = Object.prototype.hasOwnProperty.call(sent, input.key) ? sent[input.key] : undefined;
    const value = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
    if (!value && input.required) throw new BadRequest(`${input.label} is required`);
    if (value.length > 500) throw new BadRequest(`${input.label} is too long`);
    if (value) result[input.key] = value;
  }
  return result;
}

export async function createPayout(req: Request, res: Response) {
  const affiliateId = req.affiliate!.id;
  const amount = Number(req.body.amount);
  const [method] = await db
    .select()
    .from(payoutMethods)
    .where(and(eq(payoutMethods.id, req.body.paymentMethodId), eq(payoutMethods.status, "active")))
    .limit(1);
  if (!method) throw new NotFound("Payout method not found");
  const inputs = readInputs(parseJsonIfNeeded(method.inputs) as PayoutMethodInput[], req.body.inputs);

  await db.transaction(async (tx) => {
    // Locked before the balance is read, so two requests cannot spend the same money
    await tx.select({ id: affiliates.id }).from(affiliates).where(eq(affiliates.id, affiliateId)).for("update");
    const wallet = await getAffiliateWallet(affiliateId, tx);
    if (amount > wallet.available) throw new BadRequest("Amount is greater than the available balance");
    await tx.insert(affiliatePayouts).values({
      affiliate_id: affiliateId,
      payout_method_id: method.id,
      amount: amount.toFixed(2),
      inputs,
    });
  });
  return SuccessResponse(res, { message: "Payout requested successfully", status: "pending" }, 201);
}

async function sendPayoutPage(req: Request, res: Response, status?: string) {
  const { page, limit, offset } = getListParams(req);
  const where = and(
    eq(affiliatePayouts.affiliate_id, req.affiliate!.id),
    status ? eq(affiliatePayouts.status, status as "pending" | "accepted" | "rejected") : undefined
  );
  const [[count], rows] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(affiliatePayouts).where(where),
    db
      .select({ payout: affiliatePayouts, method_name: payoutMethods.name })
      .from(affiliatePayouts)
      .innerJoin(payoutMethods, eq(affiliatePayouts.payout_method_id, payoutMethods.id))
      .where(where)
      .orderBy(desc(affiliatePayouts.createdAt))
      .limit(limit)
      .offset(offset),
  ]);
  return SuccessResponse(
    res,
    {
      items: rows.map(({ payout, method_name }) => ({
        id: payout.id,
        amount: Number(payout.amount),
        status: payout.status,
        paymentMethod: { id: payout.payout_method_id, name: method_name },
        inputs: parseJsonIfNeeded(payout.inputs),
        rejectReason: payout.reject_reason,
        createdAt: payout.createdAt,
        decidedAt: payout.decided_at,
      })),
      page,
      limit,
      total: Number(count?.total || 0),
    },
    200
  );
}

export async function listPayouts(req: Request, res: Response) {
  return sendPayoutPage(req, res, req.query.status as string | undefined);
}

export async function listPendingPayouts(req: Request, res: Response) {
  return sendPayoutPage(req, res, "pending");
}

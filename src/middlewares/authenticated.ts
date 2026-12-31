import { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../models/db";
import { affiliates } from "../models/schema";
import { ForbiddenError, UnauthorizedError } from "../Errors";
import { verifyAffiliateToken } from "../utils/auth";

type Affiliate = typeof affiliates.$inferSelect;

/** Throws when the account may not use the dashboard. Used at login and on every request. */
export function assertAffiliateAllowed(affiliate: Affiliate): void {
  if (!affiliate.email_verified) throw new ForbiddenError("Email is not verified");
  if (affiliate.approval_status !== "approved") {
    throw new ForbiddenError("Affiliate is not approved", {
      approvalStatus: affiliate.approval_status,
      rejectReason: affiliate.approval_status === "rejected" ? affiliate.reject_reason : null,
    });
  }
  if (affiliate.status !== "active") throw new ForbiddenError("Affiliate is inactive");
}

export const authenticated = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) throw new UnauthorizedError("No token provided");

    const { id } = verifyAffiliateToken(authHeader.slice("Bearer ".length));
    const [affiliate] = await db.select().from(affiliates).where(eq(affiliates.id, id)).limit(1);
    if (!affiliate) throw new UnauthorizedError("Invalid token");

    assertAffiliateAllowed(affiliate);
    req.affiliate = affiliate;
    next();
  } catch (error) {
    next(error);
  }
};

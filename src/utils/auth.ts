import jwt from "jsonwebtoken";
import { UnauthorizedError } from "../Errors";
import type { TokenPayload } from "../types/custom";
import "dotenv/config";

const JWT_SECRET = process.env.JWT_SECRET as string;

/** `role` keeps this token out of the other services, which share the same secret. */
export const generateAffiliateToken = (id: string): string => {
  const payload: TokenPayload = { id, role: "affiliate" };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "7d" });
};

/** Store and super admin tokens are signed with the same secret, so the role is checked too. */
export const verifyAffiliateToken = (token: string): TokenPayload => {
  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, JWT_SECRET) as TokenPayload;
  } catch {
    throw new UnauthorizedError("Invalid token");
  }
  if (payload.role !== "affiliate") throw new UnauthorizedError("Invalid token");
  return payload;
};

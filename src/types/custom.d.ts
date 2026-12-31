import type { affiliates } from "../models/schema";

export interface TokenPayload {
  id: string;
  role: "affiliate";
}

declare global {
  namespace Express {
    interface Request {
      /** Set by the `authenticated` middleware. */
      affiliate?: typeof affiliates.$inferSelect;
    }
  }
}

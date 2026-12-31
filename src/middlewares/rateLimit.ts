import rateLimit, { ipKeyGenerator } from "express-rate-limit";

/** Limits attempts by address and email, for login and for the paths that send an email. */
export function limitByEmail(limit: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
      `${ipKeyGenerator(req.ip ?? "")}|${String(req.body?.email ?? "").trim().toLowerCase()}`,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: { code: 429, message: "Too many attempts, try again later" },
      });
    },
  });
}

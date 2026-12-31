import { Router } from "express";
import path from "path";
import { timingSafeEqual } from "crypto";
import { NotFound, UnauthorizedError } from "../Errors";
import { privateUploadsDir } from "../middlewares/upload";

const router = Router();

router.use((req, _res, next) => {
  const secret = Buffer.from(process.env.INTERNAL_API_SECRET ?? "");
  const sent = Buffer.from(String(req.headers["x-internal-secret"] ?? ""));
  if (secret.length === 0 || secret.length !== sent.length || !timingSafeEqual(secret, sent)) {
    throw new UnauthorizedError("Unauthorized");
  }
  next();
});

/** National id image, read by the super admin service. */
router.get("/national-id/:file", (req, res, next) => {
  res.sendFile(path.basename(req.params.file), { root: privateUploadsDir }, (error) => {
    if (error && !res.headersSent) next(new NotFound("National id image not found"));
  });
});

export default router;

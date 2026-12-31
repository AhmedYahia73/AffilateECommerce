import { NextFunction, Request, Response, Router } from "express";
import { login, resendVerification, signup, verifyEmail } from "../../controllers/affilate/auth";
import { getBranding, updateBranding } from "../../controllers/affilate/branding";
import {
  getExtraById,
  listExtras,
  listPackages,
  updateExtraPrice,
  updatePackagePrice,
} from "../../controllers/affilate/catalog";
import { getDomain, saveDomain, verifyDomain } from "../../controllers/affilate/domain";
import {
  createPayout,
  getInsights,
  getProfitSettingsForAffiliate,
  getWallet,
  listPayoutMethods,
  listPayouts,
  listPendingPayouts,
  listProfits,
} from "../../controllers/affilate/finance";
import {
  checkStoreSubdomain,
  createStore,
  getStoreById,
  listStores,
  verifyStoreDomain,
} from "../../controllers/affilate/stores";
import { authenticated } from "../../middlewares/authenticated";
import { limitByEmail } from "../../middlewares/rateLimit";
import { privateUploadsDir, publicUploadsDir, uploadImageField } from "../../middlewares/upload";
import { validate } from "../../middlewares/validation";
import { catchAsync } from "../../utils/catchAsync";
import { parseJsonIfNeeded } from "../../utils/localization";
import {
  loginSchema,
  resendVerificationSchema,
  signupSchema,
  verifyEmailSchema,
} from "../../validators/affilate/auth";
import { extraPriceSchema, packagePriceSchema } from "../../validators/affilate/catalog";
import { idParamSchema } from "../../validators/affilate/common";
import { brandingSchema, domainSchema } from "../../validators/affilate/domain";
import {
  createPayoutSchema,
  insightsSchema,
  listPayoutsSchema,
  listProfitsSchema,
} from "../../validators/affilate/finance";
import {
  checkSubdomainSchema,
  createStoreSchema,
  listStoresSchema,
} from "../../validators/affilate/stores";

const router = Router();

/** A multipart request sends `socialLinks` as JSON text. */
const parseSocialLinks = (req: Request, _res: Response, next: NextFunction) => {
  if (req.body?.socialLinks === "") req.body.socialLinks = null;
  else if (req.body) req.body.socialLinks = parseJsonIfNeeded(req.body.socialLinks);
  next();
};

// Public
router.post(
  "/signup",
  uploadImageField("nationalIdImage", privateUploadsDir),
  limitByEmail(10),
  parseSocialLinks,
  validate(signupSchema),
  catchAsync(signup)
);
router.post("/verify-email", validate(verifyEmailSchema), catchAsync(verifyEmail));
router.post(
  "/resend-verification",
  limitByEmail(5),
  validate(resendVerificationSchema),
  catchAsync(resendVerification)
);
router.post("/login", limitByEmail(10), validate(loginSchema), catchAsync(login));

// Every path below needs an approved and active affiliate
router.use(authenticated);

router.get("/insights", validate(insightsSchema), catchAsync(getInsights));

router.get("/packages", catchAsync(listPackages));
router.put("/packages/:id/price", validate(packagePriceSchema), catchAsync(updatePackagePrice));
router.get("/extras", catchAsync(listExtras));
router.get("/extras/:id", validate(idParamSchema), catchAsync(getExtraById));
router.put("/extras/:id/price", validate(extraPriceSchema), catchAsync(updateExtraPrice));

router.get("/branding", catchAsync(getBranding));
router.put("/branding", uploadImageField("logo", publicUploadsDir), validate(brandingSchema), catchAsync(updateBranding));

router.get("/domain", catchAsync(getDomain));
router.post("/domain", validate(domainSchema), catchAsync(saveDomain));
router.post("/domain/verify", catchAsync(verifyDomain));

router.post("/check-subdomain", validate(checkSubdomainSchema), catchAsync(checkStoreSubdomain));
router.get("/stores", validate(listStoresSchema), catchAsync(listStores));
router.post("/stores", validate(createStoreSchema), catchAsync(createStore));
router.get("/stores/:id", validate(idParamSchema), catchAsync(getStoreById));
router.post("/stores/:id/verify-domain", validate(idParamSchema), catchAsync(verifyStoreDomain));

router.get("/profit-settings", catchAsync(getProfitSettingsForAffiliate));
router.get("/profits", validate(listProfitsSchema), catchAsync(listProfits));
router.get("/wallet", catchAsync(getWallet));
router.get("/payout-methods", catchAsync(listPayoutMethods));
router.get("/payouts/pending", catchAsync(listPendingPayouts));
router.get("/payouts", validate(listPayoutsSchema), catchAsync(listPayouts));
router.post("/payouts", validate(createPayoutSchema), catchAsync(createPayout));

export default router;

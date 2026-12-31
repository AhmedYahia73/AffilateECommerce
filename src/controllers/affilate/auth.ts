import { Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import { createHash, randomBytes } from "crypto";
import bcrypt from "bcrypt";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../../models/db";
import { affiliates, type AffiliateSocialLinks } from "../../models/schema";
import { AppError, BadRequest, ConflictError, UnauthorizedError } from "../../Errors";
import { assertAffiliateAllowed } from "../../middlewares/authenticated";
import { privateUploadsDir, removeUploadedFile } from "../../middlewares/upload";
import { generateAffiliateToken } from "../../utils/auth";
import { SuccessResponse } from "../../utils/response";
import { sendAffiliateVerificationEmail } from "../../utils/sendEmails";

type Affiliate = typeof affiliates.$inferSelect;

const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;
// Compared when the email is unknown, so the answer takes the same time
const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), 10);

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function newVerification() {
  const token = randomBytes(32).toString("hex");
  return {
    token,
    columns: {
      verification_token: hashToken(token),
      verification_expires_at: new Date(Date.now() + TOKEN_LIFETIME_MS),
    },
  };
}

function formatAffiliate(row: Affiliate) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    emailVerified: Boolean(row.email_verified),
    approvalStatus: row.approval_status,
    status: row.status,
  };
}

async function findByEmail(email: string): Promise<Affiliate | undefined> {
  const [row] = await db.select().from(affiliates).where(eq(affiliates.email, email)).limit(1);
  return row;
}

function buildSocialLinks(sent?: Partial<AffiliateSocialLinks> | null): AffiliateSocialLinks {
  return {
    facebook: sent?.facebook ?? null,
    instagram: sent?.instagram ?? null,
    x: sent?.x ?? null,
    tiktok: sent?.tiktok ?? null,
    youtube: sent?.youtube ?? null,
    linkedin: sent?.linkedin ?? null,
    snapchat: sent?.snapchat ?? null,
    website: sent?.website ?? null,
  };
}

export async function signup(req: Request, res: Response) {
  const file = req.file;
  if (!file) throw new BadRequest("nationalIdImage is required");

  const email = normalizeEmail(req.body.email);
  const verification = newVerification();
  let previousImage: string | undefined;
  try {
    const existing = await findByEmail(email);
    // Only an unverified or a rejected account can be replaced
    if (existing && existing.email_verified && existing.approval_status !== "rejected") {
      throw new ConflictError("Email already exists");
    }

    const values = {
      name: req.body.name.trim(),
      phone: req.body.phone.trim(),
      password: await bcrypt.hash(req.body.password, 10),
      social_links: buildSocialLinks(req.body.socialLinks),
      national_id_image: file.filename,
      email_verified: false,
      approval_status: "pending" as const,
      reject_reason: null,
      ...verification.columns,
    };
    if (existing) {
      // The old state is checked again, because it can change after it was read
      const [result] = await db
        .update(affiliates)
        .set(values)
        .where(
          and(
            eq(affiliates.id, existing.id),
            eq(affiliates.email_verified, existing.email_verified),
            eq(affiliates.approval_status, existing.approval_status)
          )
        );
      if (!result.affectedRows) throw new ConflictError("Email already exists");
      previousImage = existing.national_id_image;
    } else {
      await db.insert(affiliates).values({ email, ...values });
    }
  } catch (error) {
    await removeUploadedFile(file);
    throw error;
  }

  if (previousImage) {
    await fs.unlink(path.join(privateUploadsDir, path.basename(previousImage))).catch(() => {});
  }

  try {
    await sendAffiliateVerificationEmail({
      to: email,
      name: req.body.name.trim(),
      token: verification.token,
    });
  } catch (error: any) {
    console.error("[Affiliate] Verification email failed:", error?.message || error);
    throw new AppError("The account was saved but the verification email was not sent. Resend it.", 502);
  }

  const created = await findByEmail(email);
  return SuccessResponse(res, { affiliate: formatAffiliate(created!) }, 201);
}

export async function verifyEmail(req: Request, res: Response) {
  const [result] = await db
    .update(affiliates)
    .set({ email_verified: true, verification_token: null, verification_expires_at: null })
    .where(
      and(
        eq(affiliates.verification_token, hashToken(req.body.token)),
        gt(affiliates.verification_expires_at, new Date())
      )
    );
  if (!result.affectedRows) throw new BadRequest("Verification token is invalid or expired");
  return SuccessResponse(
    res,
    { message: "Email verified successfully", emailVerified: true, approvalStatus: "pending" },
    200
  );
}

/** Always answers success, so it does not reveal which emails are registered. */
export async function resendVerification(req: Request, res: Response) {
  const affiliate = await findByEmail(normalizeEmail(req.body.email));
  if (affiliate && !affiliate.email_verified) {
    const verification = newVerification();
    await db.update(affiliates).set(verification.columns).where(eq(affiliates.id, affiliate.id));
    // Not awaited: the time of the answer would reveal that the email exists
    void sendAffiliateVerificationEmail({
      to: affiliate.email,
      name: affiliate.name,
      token: verification.token,
    }).catch((error) => console.error("[Affiliate] Verification email failed:", error?.message || error));
  }
  return SuccessResponse(
    res,
    { message: "If the account needs verification, a new link was sent" },
    200
  );
}

export async function login(req: Request, res: Response) {
  const affiliate = await findByEmail(normalizeEmail(req.body.email));
  const matches = await bcrypt.compare(req.body.password, affiliate?.password ?? DUMMY_HASH);
  if (!affiliate || !matches) throw new UnauthorizedError("Email or password is wrong");
  assertAffiliateAllowed(affiliate);
  return SuccessResponse(
    res,
    { token: generateAffiliateToken(affiliate.id), affiliate: formatAffiliate(affiliate) },
    200
  );
}

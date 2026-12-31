import { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../../models/db";
import { affiliates } from "../../models/schema";
import { BadRequest } from "../../Errors";
import { getFileUrl, removeUploadedFile } from "../../middlewares/upload";
import { deleteImage } from "../../utils/handleImages";
import { SuccessResponse } from "../../utils/response";

export async function getBranding(req: Request, res: Response) {
  const row = req.affiliate!;
  return SuccessResponse(
    res,
    {
      brandName: row.brand_name,
      logo: row.logo,
      primaryColor: row.primary_color,
      secondaryColor: row.secondary_color,
    },
    200
  );
}

export async function updateBranding(req: Request, res: Response) {
  const row = req.affiliate!;
  if (!req.file && !row.logo) throw new BadRequest("logo is required");

  const branding = {
    brand_name: req.body.brandName.trim() as string,
    primary_color: req.body.primaryColor as string,
    secondary_color: req.body.secondaryColor as string,
    logo: req.file ? getFileUrl(req, req.file) : row.logo,
  };
  try {
    await db.update(affiliates).set(branding).where(eq(affiliates.id, row.id));
  } catch (error) {
    await removeUploadedFile(req.file);
    throw error;
  }
  if (req.file && row.logo) await deleteImage(row.logo);

  return SuccessResponse(
    res,
    {
      brandName: branding.brand_name,
      logo: branding.logo,
      primaryColor: branding.primary_color,
      secondaryColor: branding.secondary_color,
    },
    200
  );
}

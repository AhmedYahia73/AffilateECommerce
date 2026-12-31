import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import multer from "multer";
import { NextFunction, Request, Response } from "express";
import { BadRequest } from "../Errors";

export const publicUploadsDir = path.join(__dirname, "../..", "uploads");

/** National ids. Never served by express.static. */
export const privateUploadsDir = path.resolve(
  process.env.AFFILIATE_PRIVATE_UPLOADS_DIR || path.join(__dirname, "../..", "private_uploads")
);

// The extension comes from this list, never from the client's file name, so an uploaded file
// cannot be served as HTML or SVG
const EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
};

/** Single image field in a multipart request. A JSON request passes through unchanged. */
export function uploadImageField(fieldName: string, directory: string) {
  fs.mkdirSync(directory, { recursive: true });
  const parse = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, directory),
      filename: (_req, file, cb) => cb(null, `${randomUUID()}${EXTENSIONS[file.mimetype]}`),
    }),
    fileFilter: (_req, file, cb) => {
      if (EXTENSIONS[file.mimetype]) cb(null, true);
      else cb(new BadRequest("Only PNG, JPEG, and WebP images are allowed"));
    },
    limits: { fileSize: 10 * 1024 * 1024 },
  }).single(fieldName);

  return (req: Request, res: Response, next: NextFunction) => {
    // A refused request leaves no file. After a server error the account may already use the file
    res.on("finish", () => {
      if (res.statusCode >= 400 && res.statusCode < 500) void removeUploadedFile(req.file);
    });
    parse(req, res, (err: any) => {
      if (err instanceof multer.MulterError) return next(new BadRequest(err.message));
      next(err);
    });
  };
}

export function getFileUrl(req: Request, file: Express.Multer.File): string {
  return `${req.protocol}://${req.get("host")}/uploads/${file.filename}`;
}

export async function removeUploadedFile(file?: Express.Multer.File): Promise<void> {
  if (file) await fs.promises.unlink(file.path).catch(() => {});
}

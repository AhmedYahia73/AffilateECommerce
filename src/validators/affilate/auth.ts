import z from "zod";

const SOCIAL_KEYS = ["facebook", "instagram", "x", "tiktok", "youtube", "linkedin", "snapchat", "website"] as const;

const email = z
  .string({ required_error: "Email is required" })
  .trim()
  .email("Invalid email")
  .max(255);
const link = z
  .string()
  .trim()
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a URL")
  .nullable()
  .optional();

export const socialLinksSchema = z.object(
  Object.fromEntries(SOCIAL_KEYS.map((key) => [key, link])) as Record<(typeof SOCIAL_KEYS)[number], typeof link>
);

export const signupSchema = z.object({
  body: z
    .object({
      name: z.string({ required_error: "Name is required" }).trim().min(1, "Name is required").max(255),
      email,
      phone: z.string({ required_error: "Phone is required" }).trim().min(1, "Phone is required").max(50),
      password: z
        .string({ required_error: "Password is required" })
        .min(6, "Password must be at least 6 characters long"),
      confirmPassword: z.string({ required_error: "confirmPassword is required" }),
      socialLinks: socialLinksSchema.nullable().optional(),
    })
    .refine((body) => body.password === body.confirmPassword, {
      message: "Passwords do not match",
      path: ["confirmPassword"],
    }),
});

export const verifyEmailSchema = z.object({
  body: z.object({ token: z.string({ required_error: "token is required" }).min(1, "token is required") }),
});

export const resendVerificationSchema = z.object({ body: z.object({ email }) });

export const loginSchema = z.object({
  body: z.object({
    email,
    password: z.string({ required_error: "Password is required" }).min(1, "Password is required"),
  }),
});

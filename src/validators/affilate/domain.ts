import z from "zod";

const hexColor = z
  .string({ required_error: "Color is required" })
  .regex(/^#[0-9a-fA-F]{6}$/, "Color must be # plus 6 hex digits");

export const brandingSchema = z.object({
  body: z.object({
    brandName: z
      .string({ required_error: "brandName is required" })
      .trim()
      .min(1, "brandName is required")
      .max(255),
    primaryColor: hexColor,
    secondaryColor: hexColor,
  }),
});

export const subdomainName = z
  .string({ required_error: "Subdomain is required" })
  .min(3, "Subdomain must be at least 3 characters")
  .max(59, "Subdomain is too long")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Subdomain can only contain lowercase letters, numbers, and hyphens");

export const domainSchema = z.object({
  body: z.discriminatedUnion("domainType", [
    z.object({
      domainType: z.literal("subdomain"),
      subdomain: subdomainName,
      customDomain: z.string().nullable().optional(),
    }),
    z.object({
      domainType: z.literal("custom"),
      subdomain: z.string().nullable().optional(),
      customDomain: z
        .string({ required_error: "customDomain is required" })
        .trim()
        .min(1, "customDomain is required")
        .max(255)
        .refine((val) => !/^[a-z]+:\/\//i.test(val), "customDomain must not include protocol (e.g. https://)"),
    }),
  ]),
});

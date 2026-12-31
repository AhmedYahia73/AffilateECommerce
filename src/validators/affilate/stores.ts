import z from "zod";
import { subdomainName } from "./domain";

export const createStoreSchema = z.object({
  body: z
    .object({
      name: z.string({ required_error: "Name is required" }).trim().min(1, "Name is required").max(255),
      email: z.string({ required_error: "Email is required" }).trim().email("Invalid email").max(255),
      phone: z.string({ required_error: "Phone is required" }).trim().min(1, "Phone is required").max(50),
      password: z
        .string({ required_error: "Password is required" })
        .min(6, "Password must be at least 6 characters long"),
      subdomain: subdomainName,
      sales_name: z.string().trim().max(255).nullable().optional(),
      domainType: z.enum(["subdomain", "custom"], { required_error: "domainType is required" }),
      customDomain: z.string().trim().max(255).nullable().optional(),
      extras: z
        .array(
          z.object({
            extraId: z.string().uuid("Invalid extraId"),
            billing: z.enum(["once", "monthly", "yearly"]),
          })
        )
        .refine(
          (items) => new Set(items.map((item) => item.extraId)).size === items.length,
          "An extra can be sent once"
        )
        .nullable()
        .optional(),
    })
    .refine((body) => body.domainType !== "custom" || !!body.customDomain, {
      message: "customDomain is required",
      path: ["customDomain"],
    }),
});

export const listStoresSchema = z.object({
  query: z.object({
    domainType: z.enum(["subdomain", "custom"]).optional(),
    domainStatus: z.enum(["active", "pending"]).optional(),
    source: z.enum(["affiliate", "signup"]).optional(),
  }),
});

export const checkSubdomainSchema = z.object({
  body: z.object({ subdomain: z.string({ required_error: "Subdomain is required" }) }),
});

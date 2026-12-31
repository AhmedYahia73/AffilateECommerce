import z from "zod";
import { idParams, money } from "./common";

export const packagePriceSchema = z.object({
  params: idParams,
  body: z.object({ affiliatePrice: money.nullable() }),
});

export const extraPriceSchema = z.object({
  params: idParams,
  body: z
    .object({
      affiliatePrice: money.nullable().optional(),
      affiliateMonthlyPrice: money.nullable().optional(),
      affiliateYearlyPrice: money.nullable().optional(),
    })
    .refine((body) => Object.values(body).some((value) => value !== undefined), "Send at least one price"),
});

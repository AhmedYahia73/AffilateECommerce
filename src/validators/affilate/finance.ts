import z from "zod";
import { dateString, money } from "./common";

const validRange = (query: { from?: string; to?: string }) =>
  !query.from || !query.to || query.from <= query.to;
const rangeError = { message: "from must not be after to", path: ["from"] };

export const insightsSchema = z.object({
  query: z.object({ from: dateString, to: dateString }).refine(validRange, rangeError),
});

export const listProfitsSchema = z.object({
  query: z
    .object({
      status: z.enum(["pending", "credited", "expired"]).optional(),
      storeId: z.string().uuid("Invalid storeId").optional(),
      from: dateString,
      to: dateString,
    })
    .refine(validRange, rangeError),
});

export const createPayoutSchema = z.object({
  body: z.object({
    paymentMethodId: z.string({ required_error: "paymentMethodId is required" }).uuid("Invalid paymentMethodId"),
    amount: money,
    inputs: z.record(z.unknown()),
  }),
});

export const listPayoutsSchema = z.object({
  query: z.object({ status: z.enum(["pending", "accepted", "rejected"]).optional() }),
});

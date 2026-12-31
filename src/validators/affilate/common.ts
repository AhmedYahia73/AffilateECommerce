import z from "zod";

export const idParams = z.object({ id: z.string().uuid("Invalid ID") });
export const idParamSchema = z.object({ params: idParams });

const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .refine(isRealDate, "Date is not valid")
  .optional();

/** Money with at most two decimals, as a number or a string. */
export const money = z
  .union([z.number().finite(), z.string().trim().regex(/^\d+(\.\d{1,2})?$/, "Invalid amount")])
  .refine((value) => {
    const amount = Number(value);
    return amount > 0 && amount <= 99999999.99 && Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6;
  }, "Amount must be greater than 0 with at most 2 decimals");

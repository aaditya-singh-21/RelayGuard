import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const userId = z.string().trim().min(1);
const positive = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().positive());
const pagination = { page: positive.default(1), pageSize: positive.pipe(z.int().max(100)).default(25) };
const timestamp = z.iso.datetime({ offset: true }).transform(value => new Date(value)).pipe(z.date());
const range = { from: timestamp.optional(), to: timestamp.optional() };
export type Range = { from?: Date; to?: Date };
function ordered({ from, to }: Range) {
  return !from || !to || from < to;
}
function validOffset({ page, pageSize }: { page: number; pageSize: number }) {
  return Number.isSafeInteger((page - 1) * pageSize);
}
const common = { ...pagination, ...range, orderId: id.optional(), paymentId: id.optional() };
export const dashboard = z.strictObject(range).refine(ordered);
export const events = z.strictObject({
  ...common, status: z.enum(["PENDING", "PROCESSING", "RETRYING", "FAILED", "COMPLETED"]).optional(),
  // BSON regular expressions cannot contain an embedded NUL.
  q: z.string().min(1).max(128).refine(value => !value.includes("\0")).optional(),
}).refine(ordered).refine(validOffset);
export const grants = z.strictObject({ ...common, userId: userId.optional() })
  .refine(ordered).refine(validOffset);
export const attempts = z.strictObject({ ...pagination, cycle: positive.optional() }).refine(validOffset);
export const eventPath = z.strictObject({ eventId: id });
export const userPath = z.strictObject({ userId });
export const replay = z.strictObject({ expectedCycle: z.int().positive().lt(Number.MAX_SAFE_INTEGER) });

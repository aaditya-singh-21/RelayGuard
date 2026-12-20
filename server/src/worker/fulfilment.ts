import { CreditGrant, Order } from "../models/index.js";
import type { PaymentEvent } from "../webhooks/payment.js";

export type Result =
  | "SUCCEEDED" | "LEASE_LOST" | "TEMPORARY_ERROR" | "MISSING_GRANT"
  | "UNKNOWN_ORDER" | "AMOUNT_MISMATCH" | "CURRENCY_MISMATCH" | "GRANT_CONFLICT";

// Omitting the lease check makes final recovery strictly read-only.
export async function fulfil(
  event: PaymentEvent,
  ownsLease?: () => Promise<boolean>,
  shouldFail?: () => Promise<boolean>,
): Promise<Result> {
  try {
    const { orderId, paymentId } = event;
    const order = await Order.findOne({ orderId }).lean();
    if (!order) return "UNKNOWN_ORDER";
    if (order.amountPaise !== event.amountPaise) return "AMOUNT_MISMATCH";
    if (order.currency !== event.currency) return "CURRENCY_MISMATCH";

    const { userId, credits } = order;
    async function reconcile() {
      const grant = await CreditGrant.findOne({ $or: [{ orderId }, { paymentId }] }).lean();
      if (!grant) return null;
      const matches = grant.orderId === orderId && grant.paymentId === paymentId &&
        grant.userId === userId && grant.credits === credits;
      return matches ? "SUCCEEDED" as const : "GRANT_CONFLICT" as const;
    }

    const existing = await reconcile();
    if (existing) return existing;
    if (!ownsLease) return "MISSING_GRANT";
    // Keep the last ownership check after any asynchronous demo lookup.
    if (shouldFail && await shouldFail()) return "TEMPORARY_ERROR";
    if (!(await ownsLease())) return "LEASE_LOST";

    try {
      const result = await CreditGrant.insertMany(
        [{ orderId, paymentId, userId, credits }],
        { rawResult: true },
      );
      return result.acknowledged && result.insertedCount === 1
        ? "SUCCEEDED" : "TEMPORARY_ERROR";
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        return (await reconcile()) ?? "TEMPORARY_ERROR";
      }
      return "TEMPORARY_ERROR";
    }
  } catch {
    return "TEMPORARY_ERROR";
  }
}

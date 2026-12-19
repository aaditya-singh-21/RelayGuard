import { WebhookEvent } from "../models/webhook-event.js";
import type { PaymentEvent } from "./payment.js";

export async function storePayment(event: PaymentEvent) {
  // Let the unique eventId index arbitrate concurrent deliveries.
  try {
    // Keep model defaults and validation, but obtain the driver's acknowledgement.
    const result = await WebhookEvent.insertMany(
      [{ ...event, status: "PENDING" }],
      { rawResult: true },
    );
    if (result.acknowledged !== true || result.insertedCount !== 1) {
      throw new Error("Webhook insert could not be confirmed");
    }
    return "stored";
  } catch (error) {
    if (
      !error || typeof error !== "object" ||
      !("code" in error) || error.code !== 11000
    ) throw error;
  }

  const existing = await WebhookEvent.findOne({ eventId: event.eventId }).lean();
  if (!existing) throw new Error("Duplicate event could not be confirmed");
  const matches =
    existing.paymentId === event.paymentId &&
    existing.orderId === event.orderId &&
    existing.amountPaise === event.amountPaise &&
    existing.currency === event.currency;
  return matches ? "duplicate" : "conflict";
}

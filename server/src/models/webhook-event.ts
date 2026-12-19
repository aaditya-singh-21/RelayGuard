import { model, Schema } from "mongoose";
import { positiveInteger, requiredText } from "./fields.js";

const lastErrorSchema = new Schema(
  { code: requiredText, message: requiredText },
  { _id: false },
);

const counter = { ...positiveInteger, min: 0, default: 0 };

const webhookEventSchema = new Schema(
  {
    eventId: { ...requiredText, immutable: true },
    paymentId: { ...requiredText, immutable: true },
    orderId: { ...requiredText, immutable: true },
    amountPaise: { ...positiveInteger, immutable: true },
    currency: { ...requiredText, match: /^[A-Z]{3}$/, immutable: true },
    status: {
      type: String,
      required: true,
      enum: ["PENDING", "PROCESSING", "RETRYING", "FAILED", "COMPLETED"],
      default: "PENDING",
    },
    cycle: { ...positiveInteger, default: 1 },
    attemptCount: counter,
    recoveryCount: counter,
    nextAttemptAt: { type: Date, default: Date.now },
    lockToken: { type: String, trim: true },
    lockedUntil: Date,
    lastError: lastErrorSchema,
  },
  { collection: "webhook_events", timestamps: true },
);

webhookEventSchema.index({ eventId: 1 }, { unique: true });
webhookEventSchema.index({ status: 1, nextAttemptAt: 1 });
webhookEventSchema.index({ status: 1, lockedUntil: 1 });

export const WebhookEvent = model("WebhookEvent", webhookEventSchema);

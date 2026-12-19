import { model, Schema } from "mongoose";
import { positiveInteger, requiredText } from "./fields.js";

const creditGrantSchema = new Schema(
  {
    orderId: { ...requiredText, immutable: true },
    paymentId: { ...requiredText, immutable: true },
    userId: { ...requiredText, immutable: true },
    credits: { ...positiveInteger, immutable: true },
  },
  { collection: "credit_grants", timestamps: { updatedAt: false } },
);

creditGrantSchema.index({ orderId: 1 }, { unique: true });
creditGrantSchema.index({ paymentId: 1 }, { unique: true });
creditGrantSchema.index({ userId: 1 });

export const CreditGrant = model("CreditGrant", creditGrantSchema);

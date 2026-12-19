import { model, Schema } from "mongoose";
import { positiveInteger, requiredText } from "./fields.js";

const orderSchema = new Schema(
  {
    orderId: { ...requiredText, immutable: true },
    userId: { ...requiredText, immutable: true },
    amountPaise: { ...positiveInteger, immutable: true },
    currency: { ...requiredText, enum: ["INR"], immutable: true },
    credits: { ...positiveInteger, immutable: true },
  },
  { collection: "orders", timestamps: { updatedAt: false } },
);

orderSchema.index({ orderId: 1 }, { unique: true });

export const Order = model("Order", orderSchema);

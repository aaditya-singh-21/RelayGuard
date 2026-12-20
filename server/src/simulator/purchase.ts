import { randomUUID } from "node:crypto";
import { model, Schema } from "mongoose";
import { z } from "zod";
import { positiveInteger, requiredText } from "../models/fields.js";
import { Order } from "../models/order.js";

export const failureMode = z.enum(["NORMAL", "TEMPORARY", "PERSISTENT"]);
const identifier = { ...requiredText, immutable: true, unique: true } as const;

const purchaseSchema = new Schema({
  orderId: identifier,
  paymentId: identifier,
  eventId: identifier,
  amountPaise: { ...positiveInteger, immutable: true },
  currency: { ...requiredText, enum: ["INR"], immutable: true },
  failureMode: { ...requiredText, enum: failureMode.options },
}, { collection: "simulator_purchases", timestamps: true });

export const SimulatorPurchase = model("SimulatorPurchase", purchaseSchema);

export async function createPurchase(mode: z.infer<typeof failureMode>) {
  const terms = { orderId: "order_" + randomUUID(), amountPaise: 49900, currency: "INR" };
  const purchase = new SimulatorPurchase({
    ...terms, paymentId: "pay_" + randomUUID(), eventId: "evt_" + randomUUID(),
    failureMode: mode,
  });
  await new Order({ ...terms, userId: "demo_user", credits: 100 }).save();
  await purchase.save();
  return purchase;
}

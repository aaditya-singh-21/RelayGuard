import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export function validSignature(raw: Buffer, signature: string, secret: string) {
  if (!/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const payment = z.object({
  id: identifier,
  order_id: identifier,
  amount: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  status: z.literal("captured"),
  captured: z.literal(true).optional(),
});

const delivery = z.object({
  eventId: identifier,
  body: z.object({
    event: z.literal("payment.captured"),
    payload: z.object({ payment: z.object({ entity: payment }) }),
  }),
});

export function parsePayment(raw: Buffer, eventId: string | undefined) {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return null;
  }
  const result = delivery.safeParse({ body, eventId });
  if (!result.success) return null;
  const entity = result.data.body.payload.payment.entity;
  return {
    eventId: result.data.eventId,
    paymentId: entity.id,
    orderId: entity.order_id,
    amountPaise: entity.amount,
    currency: entity.currency,
  };
}

export type PaymentEvent = NonNullable<ReturnType<typeof parsePayment>>;

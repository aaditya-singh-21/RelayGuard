import { createHmac, randomUUID } from "node:crypto";
import { request } from "node:http";
import { z } from "zod";
import type { PaymentEvent } from "../webhooks/payment.js";

export const scenario = z.enum([
  "normal", "duplicate", "concurrent", "new-event", "invalid-signature",
  "malformed-json", "conflict", "wrong-amount", "wrong-currency", "unknown-order",
]);
type Scenario = z.infer<typeof scenario>;

function identifiers({ orderId, eventId, paymentId }: PaymentEvent) {
  return { orderId, eventId, paymentId };
}

// Only expose known receiver outcomes, even if another service owns the port.
const outcomes = new Map([
  [200, "ok"], [400, "Invalid webhook"], [401, "Invalid signature"],
  [409, "Conflicting event"], [503, "Storage unavailable"],
]);

function post(port: number, body: Buffer, eventId: string, signature: string) {
  return new Promise<number>((resolve, reject) => {
    // Native HTTP never follows redirects. Bound the entire request, including connect.
    const req = request({
      hostname: "127.0.0.1", port, path: "/api/webhooks/razorpay", method: "POST",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        "Content-Length": body.length,
        "X-Razorpay-Event-Id": eventId,
        "X-Razorpay-Signature": signature,
      },
    }, (res) => {
      res.on("error", reject);
      res.on("end", () => resolve(res.statusCode ?? 0));
      res.resume();
    });
    req.on("error", reject);
    req.end(body);
  });
}

export async function deliver(original: PaymentEvent, kind: Scenario, port: number, secret: string) {
  const ids = identifiers(original);
  async function send(variant: Scenario) {
    const sent = { ...ids };
    if (["new-event", "wrong-amount", "wrong-currency", "unknown-order"].includes(variant)) {
      sent.eventId = "evt_" + randomUUID();
    }
    if (variant === "unknown-order") sent.orderId = "order_" + randomUUID();
    const entity = {
      id: sent.paymentId, order_id: sent.orderId, status: "captured", captured: true,
      amount: original.amountPaise + (variant === "wrong-amount" || variant === "conflict" ? 1 : 0),
      currency: variant === "wrong-currency" ? "USD" : original.currency,
    };
    const payload = { event: "payment.captured", payload: { payment: { entity } } };
    const body = Buffer.from(variant === "malformed-json" ? "{" : JSON.stringify(payload));
    const mac = createHmac("sha256", secret).update(body).digest();
    if (variant === "invalid-signature") mac[0] ^= 1;
    try {
      const status = await post(port, body, sent.eventId, mac.toString("hex"));
      return { ...sent, status, response: outcomes.get(status) ?? "Unexpected response" };
    } catch {
      return { ...sent, status: null, error: "Delivery failed" };
    }
  }

  if (kind === "concurrent") {
    const deliveries = await Promise.all(Array.from({ length: 10 }, () => send("normal")));
    return { original: ids, deliveries };
  }
  const paired = kind === "duplicate" || kind === "new-event" || kind === "conflict";
  const first = await send(paired ? "normal" : kind);
  const deliveries = [first];
  if (paired && first.status === 200) deliveries.push(await send(kind));
  return { original: ids, deliveries };
}

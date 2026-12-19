import { createHmac } from "node:crypto";
import type { RequestHandler } from "express";
import { parsePayment, validSignature } from "./payment.js";
import { storePayment } from "./store.js";

export function razorpayReceiver(
  isReady: () => boolean,
  secret: string,
): RequestHandler {
  return async (req, res) => {
    const signature = req.get("x-razorpay-signature");
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!signature || !validSignature(raw, signature, secret)) {
      req.log.warn({ outcome: "invalid_signature" }, "Webhook rejected");
      return res.status(401).json({ error: "Invalid signature" });
    }

    const event = parsePayment(raw, req.get("x-razorpay-event-id"));
    if (!event) {
      req.log.warn({ outcome: "invalid_payload" }, "Webhook rejected");
      return res.status(400).json({ error: "Invalid webhook" });
    }

    let outcome;
    try {
      if (isReady()) outcome = await storePayment(event);
    } catch {
      // A failed write may have reached the database. Never acknowledge it.
    }
    if (!outcome) {
      req.log.error({ outcome: "unavailable" }, "Webhook storage uncertain");
      return res.status(503).json({ error: "Storage unavailable" });
    }
    if (outcome === "conflict") {
      const eventRef = createHmac("sha256", secret)
        .update("event:" + event.eventId)
        .digest("hex")
        .slice(0, 24);
      req.log.warn({ outcome, eventRef }, "Conflicting webhook");
      return res.status(409).json({ error: "Conflicting event" });
    }
    req.log.info({ outcome }, "Webhook accepted");
    return res.status(200).json({ status: "ok" });
  };
}

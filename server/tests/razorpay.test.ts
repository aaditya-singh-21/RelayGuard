import { createHmac } from "node:crypto";
import express from "express";
import session from "express-session";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { testAuth } from "./auth-helper.js";
import { razorpayReceiver } from "../src/webhooks/razorpay.js";
import { parsePayment, validSignature } from "../src/webhooks/payment.js";

const db = vi.hoisted(() => ({ insertMany: vi.fn(), findOne: vi.fn() }));
vi.mock("../src/models/webhook-event.js", () => ({ WebhookEvent: db }));

const secret = "test-webhook-secret";
const app = createApp(() => true, secret, testAuth());
const route = "/api/webhooks/razorpay";
const entity = {
  id: "pay_1", order_id: "order_1", amount: 49900, currency: "INR",
  status: "captured", captured: true, email: "ignored@example.org",
};
const event = {
  eventId: "evt_1", paymentId: "pay_1", orderId: "order_1",
  amountPaise: 49900, currency: "INR",
};
function payload(fields = {}) {
  return JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { ...entity, ...fields } } },
  }, null, 2);
}
function sign(body: string) {
  return createHmac("sha256", secret).update(body).digest("hex");
}
function send(body = payload(), id = event.eventId, target = app) {
  const post = request(target).post(route).type("json")
    .set("x-razorpay-signature", sign(body));
  if (id) post.set("x-razorpay-event-id", id);
  return post.send(body);
}

it("keeps health and signed raw webhooks independent of a disconnected session store", async () => {
  const store = new session.MemoryStore();
  const target = createApp(() => true, secret, testAuth(store));
  store.emit("disconnect");
  const cookie = "relayguard.sid=invalid";
  await request(target).get("/api/auth/me").set("Cookie", cookie).expect(503);
  await request(target).get("/api/health").set("Cookie", cookie).expect(200);
  db.insertMany.mockResolvedValueOnce({ acknowledged: true, insertedCount: 1 });
  await send(payload(), event.eventId, target).set("Cookie", cookie).expect(200);
});

describe("payment verification", () => {
  it("checks the exact bytes and rejects malformed digests", () => {
    const raw = Buffer.from(payload());
    const digest = sign(payload());
    expect(validSignature(raw, digest, secret)).toBe(true);
    for (const bad of ["", "a", "z".repeat(64), digest + "xx", sign(payload() + " ")]) {
      expect(validSignature(raw, bad, secret)).toBe(false);
    }
  });

  it("keeps only payment facts and rejects invalid fields", () => {
    expect(parsePayment(Buffer.from(payload()), event.eventId)).toEqual(event);
    for (const fields of [
      { id: " " }, { order_id: undefined }, { currency: "inr" },
      { amount: 0 }, { amount: 1.5 }, { amount: "1" },
      { amount: Number.MAX_SAFE_INTEGER + 1 }, { status: "failed" }, { captured: false },
    ]) {
      expect(parsePayment(Buffer.from(payload(fields)), event.eventId)).toBeNull();
    }
  });
});

describe("POST /api/webhooks/razorpay", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("requires captured status even when the optional flag is true", async () => {
    db.insertMany.mockResolvedValue({ acknowledged: true, insertedCount: 1 });
    await send(payload({ status: undefined, captured: undefined })).expect(400);
    await send(payload({ status: undefined })).expect(400);
    await send(payload({ captured: false })).expect(400);
    expect(db.insertMany).not.toHaveBeenCalled();
    await send(payload({ captured: undefined })).expect(200);
  });

  it("never acknowledges an unconfirmed insert", async () => {
    db.insertMany.mockResolvedValueOnce({ acknowledged: false, insertedCount: 1 });
    await send().expect(503);
    db.insertMany.mockResolvedValueOnce({ acknowledged: true, insertedCount: 0 });
    await send().expect(503);
    db.insertMany.mockResolvedValueOnce({ insertedCount: 1 });
    await send().expect(503);
    expect(db.findOne).not.toHaveBeenCalled();
  });

  it("rejects tampering before parsing or writing", async () => {
    await request(app).post(route).type("json")
      .set("x-razorpay-signature", sign(payload())).send(payload() + " ").expect(401);
    expect(db.insertMany).not.toHaveBeenCalled();
  });

  it("rejects malformed signed requests and ambiguous or missing IDs", async () => {
    await send("{").expect(400);
    await send("{}").expect(400);
    await send(payload().replace("payment.captured", "payment.failed")).expect(400);
    await send(payload(), "").expect(400);
    await send(payload(), "evt_a, evt_b").expect(400);
    expect(db.insertMany).not.toHaveBeenCalled();
  });

  it("acknowledges a PENDING insert and reconciles concurrent redelivery", async () => {
    const records = new Map<string, typeof event>();
    db.insertMany.mockImplementation(async ([record]: [typeof event]) => {
      if (records.has(record.eventId)) throw { code: 11000 };
      records.set(record.eventId, record);
      return { acknowledged: true, insertedCount: 1 };
    });
    db.findOne.mockImplementation(({ eventId }: typeof event) => ({
      lean: async () => records.get(eventId),
    }));
    await Promise.all([send().expect(200), send().expect(200)]);
    expect(db.insertMany).toHaveBeenCalledWith(
      [{ ...event, status: "PENDING" }], { rawResult: true },
    );
    expect([...records.values()]).toEqual([{ ...event, status: "PENDING" }]);
    expect(db.findOne).toHaveBeenCalledWith({ eventId: event.eventId });
  });

  it("accepts completed duplicates and rejects each conflicting field", async () => {
    db.insertMany.mockRejectedValue({ code: 11000 });
    db.findOne.mockReturnValue({ lean: async () => ({ ...event, status: "COMPLETED" }) });
    await send().expect(200);
    for (const fields of [
      { id: "pay_2" }, { order_id: "order_2" }, { amount: 1 }, { currency: "USD" },
    ]) {
      await send(payload(fields)).expect(409);
    }
  });

  it("correlates conflicts without logging raw identifiers or payment data", async () => {
    const warn = vi.fn();
    const receiver = express();
    receiver.use((req, _res, next) => {
      Object.assign(req, { log: { warn } });
      next();
    });
    receiver.post(route, express.raw({ type: "application/json" }),
      razorpayReceiver(() => true, secret));
    db.insertMany.mockRejectedValue({ code: 11000 });
    db.findOne.mockReturnValue({ lean: async () => event });
    for (const id of ["evt_1", "evt_1", "evt_2"]) {
      await send(payload({ amount: 1 }), id, receiver).expect(409);
    }
    const ref = warn.mock.calls[0][0].eventRef;
    expect(ref).toMatch(/^[a-f0-9]{24}$/);
    expect(warn.mock.calls[0]).toEqual([
      { outcome: "conflict", eventRef: ref }, "Conflicting webhook",
    ]);
    expect(warn.mock.calls[1]).toEqual(warn.mock.calls[0]);
    expect(warn.mock.calls[2][0].eventRef).not.toBe(ref);
  });

  it("returns 503 for disconnected, failed or unconfirmed storage", async () => {
    await send(payload(), event.eventId, createApp(() => false, secret, testAuth())).expect(503);
    expect(db.insertMany).not.toHaveBeenCalled();
    db.insertMany.mockRejectedValueOnce(new Error("write timeout"));
    await send().expect(503);
    expect(db.findOne).not.toHaveBeenCalled();
    db.insertMany.mockRejectedValue({ code: 11000 });
    db.findOne.mockReturnValueOnce({ lean: async () => null });
    await send().expect(503);
    db.findOne.mockImplementationOnce(() => { throw new Error("read failed"); });
    await send().expect(503);
  });
});

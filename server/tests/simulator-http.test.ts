import { once } from "node:events";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { credentials, testAuth } from "./auth-helper.js";
import { simulatorRouter } from "../src/simulator/routes.js";
import type { PaymentEvent } from "../src/webhooks/payment.js";

const db = vi.hoisted(() => ({
  insertMany: vi.fn(), findOne: vi.fn(), create: vi.fn(), lookup: vi.fn(), update: vi.fn(),
}));
vi.mock("../src/models/webhook-event.js", () => ({ WebhookEvent: db }));
vi.mock("../src/simulator/purchase.js", async (original) => ({
  ...await original<typeof import("../src/simulator/purchase.js")>(),
  createPurchase: db.create,
  SimulatorPurchase: { findOne: db.lookup, findOneAndUpdate: db.update },
}));

const secret = "loopback-test-secret";
const receiver = createApp(() => true, secret, testAuth());
const server = receiver.listen(0, "127.0.0.1");
const path = "/api/simulator/purchases";
const original = {
  eventId: "evt_1", orderId: "order_1", paymentId: "pay_1",
  amountPaise: 49900, currency: "INR", failureMode: "NORMAL",
};
const events = new Map<string, PaymentEvent>();
function demo(port: number, ready = true) {
  return createApp(() => ready, secret, testAuth(), simulatorRouter(port, secret));
}
async function client(port: number, ready = true) {
  const api = request.agent(demo(port, ready));
  const login = await api.post("/api/auth/login").send(credentials).expect(200);
  api.set("X-CSRF-Token", login.body.csrfToken);
  return api;
}
let port: number;
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  port = address.port;
});
afterAll(() => { server.close(); server.closeAllConnections(); });
beforeEach(() => {
  vi.resetAllMocks();
  events.clear();
  db.create.mockResolvedValue(original);
  db.lookup.mockResolvedValue(original);
  db.insertMany.mockImplementation(([event]: PaymentEvent[]) => {
    if (events.has(event.eventId)) throw { code: 11000 };
    events.set(event.eventId, event);
    return { acknowledged: true, insertedCount: 1 };
  });
  db.findOne.mockImplementation(({ eventId }) => ({ lean: () => events.get(eventId) }));
});

it("guards every simulator mutation and the future management boundary", async () => {
  const api = request.agent(demo(port));
  const resend = path + "/order_1/deliveries";
  await api.post(path).send({}).expect(401);
  await api.post(resend).send({}).expect(401);
  await api.patch(path + "/order_1").send({}).expect(401);
  await api.get("/api/management/events").expect(401);
  await api.post("/api/auth/login").send(credentials).expect(200);
  await api.post(path).send({}).expect(403);
  await api.post(resend).set("X-CSRF-Token", "invalid").send({}).expect(403);
  await api.patch(path + "/order_1").send({}).expect(403);
  await api.get("/api/management/events").expect(404);
  await api.post("/api/management/events").expect(403);
  expect(db.create).not.toHaveBeenCalled();
  expect(db.lookup).not.toHaveBeenCalled();
  expect(db.update).not.toHaveBeenCalled();
});

it("keeps demo routes absent even after login when disabled", async () => {
  const api = request.agent(receiver);
  const login = await api.post("/api/auth/login").send(credentials).expect(200);
  await api.post(path).set("X-CSRF-Token", login.body.csrfToken).send({}).expect(404);
});

it.each([
  ["normal", [200], 1], ["duplicate", [200, 200], 1],
  ["concurrent", Array(10).fill(200), 1], ["new-event", [200, 200], 2],
  ["invalid-signature", [401], 0], ["malformed-json", [400], 0],
  ["conflict", [200, 409], 1],
] as const)("delivers %s through the real receiver", async (scenario, statuses, count) => {
  const res = await (await client(port)).post(path).send({ scenario }).expect(201);
  expect(res.body.deliveries.map((d: { status: number }) => d.status)).toEqual(statuses);
  expect(events.size).toBe(count);
  for (const event of events.values()) {
    expect(event).toMatchObject({ paymentId: "pay_1", orderId: "order_1", amountPaise: 49900 });
  }
  expect(res.text).not.toContain(secret);
  expect(res.text).not.toContain("x-razorpay-signature");
});

it.each(["wrong-amount", "wrong-currency", "unknown-order"])(
  "isolates %s from the stored original", async (scenario) => {
    const api = await client(port);
    const res = await api.post(path).send({ scenario }).expect(201);
    const sent = res.body.deliveries[0];
    expect(sent.eventId).not.toBe(original.eventId);
    expect(events.get(sent.eventId)).toMatchObject({
      amountPaise: scenario === "wrong-amount" ? 49901 : 49900,
      currency: scenario === "wrong-currency" ? "USD" : "INR",
      orderId: scenario === "unknown-order" ? expect.not.stringMatching(/^order_1$/) : "order_1",
    });
    await api.post(path + "/order_1/deliveries").send({}).expect(200);
    expect(events.get(original.eventId)).toMatchObject({
      orderId: "order_1", amountPaise: 49900, currency: "INR",
    });
  },
);

it("limits controls to ready demo instances and validated inputs", async () => {
  await request(receiver).post(path).send({}).expect(404);
  await (await client(port, false)).post(path).send({}).expect(503);
  const api = await client(port);
  for (const body of [{ target: "elsewhere" }, { scenario: "bad" }, { failureMode: true }]) {
    await api.post(path).send(body).expect(400);
  }
  await api.patch(path + "/order_1").send({ failureMode: "NORMAL", amount: 1 }).expect(400);
  expect(db.create).not.toHaveBeenCalled();
  db.lookup.mockResolvedValue(null);
  await api.post(path + "/order_missing/deliveries").send({}).expect(404);
  db.update.mockResolvedValue({ ...original, failureMode: "PERSISTENT" });
  await api.patch(path + "/order_1").send({ failureMode: "PERSISTENT" }).expect(200);
  expect(db.update).toHaveBeenCalledWith({ orderId: "order_1" },
    { $set: { failureMode: "PERSISTENT" } }, expect.objectContaining({ runValidators: true }));
});

it("does not deliver after a failed save or seed a conflict after an uncertain write", async () => {
  db.create.mockRejectedValueOnce(new Error(secret));
  const failure = await (await client(port)).post(path).send({}).expect(500);
  expect(failure.text).not.toContain(secret);
  expect(db.insertMany).not.toHaveBeenCalled();
  db.insertMany.mockRejectedValueOnce(new Error(secret));
  const result = await (await client(port)).post(path).send({ scenario: "conflict" }).expect(201);
  expect(result.body.deliveries).toMatchObject([{ status: 503 }]);
  expect(db.insertMany).toHaveBeenCalledTimes(1);
});

it("retains resend identifiers on transport failure", async () => {
  const res = await (await client(1)).post(path).send({}).expect(201);
  expect(res.body).toMatchObject({
    original: { orderId: "order_1", eventId: "evt_1", paymentId: "pay_1" },
    deliveries: [{ status: null, error: "Delivery failed" }],
  });
  expect(res.text).not.toContain(secret);
});

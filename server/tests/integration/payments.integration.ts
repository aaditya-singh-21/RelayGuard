import { createHmac } from "node:crypto";
import request from "supertest";
import { expect, it } from "vitest";
import {
  CreditGrant,
  Order,
  ProcessingAttempt,
  WebhookEvent,
} from "../../src/models/index.js";
import { processOne } from "../../src/worker/process.js";
import { shouldFail } from "../../src/simulator/failure.js";
import { fixture } from "./harness.js";
import { credentials } from "./config.js";

const test = fixture();
const purchases = "/api/simulator/purchases";
const management = "/api/management";
const balance = management + "/credits/balances/demo_user";

it("persists a session across app instances, guards writes and revokes on logout", async () => {
  const api = request(test.app());
  const login = await api.post("/api/auth/login").send(credentials).expect(200);
  const cookie = login.headers["set-cookie"][0].split(";")[0];
  const next = request(test.app());
  await next.get("/api/auth/me").set("Cookie", cookie).expect(200, login.body);
  await next.get(management + "/dashboard").expect(401);
  await next.post(purchases).set("Cookie", cookie).send({}).expect(403);
  await next
    .post(management + "/events/evt_test/replay")
    .set("Cookie", cookie)
    .send({ expectedCycle: 1 })
    .expect(403);
  await next
    .post("/api/auth/logout")
    .set("Cookie", cookie)
    .set("X-CSRF-Token", login.body.csrfToken)
    .expect(200);
  await api.get("/api/auth/me").set("Cookie", cookie).expect(401);
  expect(await Order.countDocuments()).toBe(0);
});

it.each([
  ["normal", [200], 1],
  ["duplicate", [200, 200], 1],
  ["concurrent", Array(10).fill(200), 1],
  ["new-event", [200, 200], 2],
  ["conflict", [200, 409], 1],
] as const)(
  "fulfils %s deliveries exactly once",
  async (scenario, statuses, count) => {
    const api = await test.login();
    const { body } = await api.post(purchases).send({ scenario }).expect(201);
    expect(body.deliveries.map((d: { status: number }) => d.status)).toEqual(
      statuses,
    );
    const { orderId, paymentId } = body.original;
    expect(await Order.findOne({ orderId })).toMatchObject({
      amountPaise: 49900,
      credits: 100,
    });
    expect(
      await WebhookEvent.countDocuments({ orderId, status: "PENDING" }),
    ).toBe(count);
    expect(await CreditGrant.countDocuments()).toBe(0);
    const workers = await Promise.all(
      Array.from({ length: count }, () => processOne(shouldFail)),
    );
    expect(workers.every(Boolean)).toBe(true);
    expect(await WebhookEvent.countDocuments({ status: "COMPLETED" })).toBe(
      count,
    );
    expect(await CreditGrant.countDocuments()).toBe(1);
    expect(await CreditGrant.findOne()).toMatchObject({
      orderId,
      paymentId,
      credits: 100,
      userId: "demo_user",
    });
    expect((await api.get(balance).expect(200)).body).toMatchObject({
      purchasedCredits: 100,
      grantCount: 1,
    });
    if (count === 2) {
      const list = await api
        .get(management + "/events")
        .query({
          q: paymentId.toUpperCase(),
          status: "COMPLETED",
          pageSize: 1,
          page: 2,
        })
        .expect(200);
      expect(list.body.total).toBe(2);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0].paymentId).toBe(paymentId);
      const dashboard = (await api.get(management + "/dashboard").expect(200))
        .body;
      expect(dashboard.events.COMPLETED).toBe(2);
      expect(dashboard.grantCount).toBe(1);
    }
  },
);

it.each([
  ["invalid-signature", 401],
  ["malformed-json", 400],
] as const)("rejects %s before queueing", async (scenario, status) => {
  const api = await test.login();
  const { body } = await api.post(purchases).send({ scenario }).expect(201);
  expect(body.deliveries[0].status).toBe(status);
  expect(await WebhookEvent.countDocuments()).toBe(0);
  expect(await CreditGrant.countDocuments()).toBe(0);
});

it("rejects missing signature, missing event ID and uncaptured payment", async () => {
  const send = (status: string) => {
    const raw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_1",
            order_id: "order_1",
            amount: 49900,
            currency: "INR",
            status,
          },
        },
      },
    });
    const post = request(test.app())
      .post("/api/webhooks/razorpay")
      .type("json")
      .send(raw);
    return {
      post,
      signature: createHmac("sha256", test.secret).update(raw).digest("hex"),
    };
  };
  await send("captured").post.set("x-razorpay-event-id", "evt_1").expect(401);
  const valid = send("captured");
  await valid.post.set("x-razorpay-signature", valid.signature).expect(400);
  const failed = send("failed");
  await failed.post
    .set("x-razorpay-signature", failed.signature)
    .set("x-razorpay-event-id", "evt_1")
    .expect(400);
  expect(await WebhookEvent.countDocuments()).toBe(0);
  expect(await CreditGrant.countDocuments()).toBe(0);
});

it.each([
  ["unknown-order", "UNKNOWN_ORDER"],
  ["wrong-amount", "AMOUNT_MISMATCH"],
  ["wrong-currency", "CURRENCY_MISMATCH"],
] as const)("stops after one attempt for %s", async (scenario, code) => {
  const api = await test.login();
  const { body } = await api.post(purchases).send({ scenario }).expect(201);
  expect(body.deliveries[0].status).toBe(200);
  await processOne(shouldFail);
  const detail = (
    await api
      .get(management + "/events/" + body.deliveries[0].eventId)
      .expect(200)
  ).body;
  expect(detail).toMatchObject({
    status: "FAILED",
    attemptCount: 1,
    nextAttemptAt: null,
    lastError: { code },
    creditGrant: null,
  });
  if (code === "UNKNOWN_ORDER") expect(detail.order).toBeNull();
  expect(await processOne()).toBe(false);
  expect(await ProcessingAttempt.countDocuments()).toBe(1);
  expect(await CreditGrant.countDocuments()).toBe(0);
});

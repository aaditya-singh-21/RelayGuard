import { expect, it } from "vitest";
import {
  WebhookEvent,
  CreditGrant,
  ProcessingAttempt,
} from "../../src/models/index.js";
import { shouldFail } from "../../src/simulator/failure.js";
import { processOne } from "../../src/worker/process.js";
import { fixture } from "./harness.js";

const test = fixture();
const purchases = "/api/simulator/purchases";
const root = "/api/management";
const balance = root + "/credits/balances/demo_user";

async function failAndAdvance(eventId: string, attempt: number, delay: number) {
  const before = Date.now();
  expect(await processOne(shouldFail)).toBe(true);
  const after = Date.now();
  const event = await WebhookEvent.findOne({ eventId }).orFail();
  expect(event).toMatchObject({
    status: "RETRYING",
    attemptCount: attempt,
    lastError: { code: "TEMPORARY_ERROR" },
  });
  const due = event.nextAttemptAt!.getTime();
  expect(due).toBeGreaterThanOrEqual(before + delay);
  expect(due).toBeLessThanOrEqual(after + delay);
  expect(await CreditGrant.countDocuments()).toBe(0);
  expect(await processOne(shouldFail)).toBe(false);
  // Check the real scheduled time first. Only move this fixture forward.
  await WebhookEvent.updateOne(
    { eventId },
    { $set: { nextAttemptAt: new Date(0) } },
  );
}

it("retries an order-specific failure while another order completes normally", async () => {
  const api = await test.login();
  const { body } = await api
    .post(purchases)
    .send({ failureMode: "TEMPORARY" })
    .expect(201);
  const { eventId } = body.original;
  await failAndAdvance(eventId, 1, 5000);
  const other = await api.post(purchases).send({}).expect(201);
  await processOne(shouldFail);
  await processOne(shouldFail);
  expect(
    (await ProcessingAttempt.find({ eventId }).sort({ attemptNumber: 1 })).map(
      (a) => a.outcome,
    ),
  ).toEqual(["FAILED", "SUCCEEDED"]);
  expect(
    await ProcessingAttempt.countDocuments({
      eventId: other.body.original.eventId,
    }),
  ).toBe(1);
  expect(await WebhookEvent.countDocuments({ status: "COMPLETED" })).toBe(2);
  expect(await CreditGrant.countDocuments()).toBe(2);
});

it("recovers a failed purchase once and preserves 100 credits across ten redeliveries", async () => {
  const api = await test.login();
  expect((await api.get(balance).expect(200)).body.purchasedCredits).toBe(0);
  const { body } = await api
    .post(purchases)
    .send({ failureMode: "PERSISTENT" })
    .expect(201);
  expect(body.deliveries[0].status).toBe(200);
  const { eventId, orderId, paymentId } = body.original;
  const detail = root + "/events/" + eventId;
  const attempts = detail + "/attempts";
  const purchase = purchases + "/" + orderId;
  await failAndAdvance(eventId, 1, 5000);
  await failAndAdvance(eventId, 2, 10000);
  await processOne(shouldFail);
  for (let recovery = 0; recovery < 3; recovery++) {
    expect(await WebhookEvent.findOne({ eventId })).toMatchObject({
      status: "PROCESSING",
      attemptCount: 3,
      recoveryCount: recovery,
    });
    await WebhookEvent.updateOne(
      { eventId },
      { $set: { lockedUntil: new Date(0) } },
    );
    await processOne(shouldFail);
  }
  const failed = (await api.get(detail).expect(200)).body;
  expect(failed).toMatchObject({
    status: "FAILED",
    cycle: 1,
    recoveryCount: 3,
    creditGrant: null,
    order: { amountPaise: 49900, credits: 100 },
  });
  expect(await processOne(shouldFail)).toBe(false);
  expect((await api.get(balance)).body.purchasedCredits).toBe(0);
  const history = (await api.get(attempts).expect(200)).body.items;
  expect(history).toMatchObject(
    [1, 2, 3].map((attemptNumber) => ({
      cycle: 1,
      attemptNumber,
      outcome: "FAILED",
    })),
  );
  await api.patch(purchase).send({ failureMode: "NORMAL" }).expect(200);
  const replay = () =>
    api.post(detail + "/replay").send({ expectedCycle: failed.cycle });
  const outcomes = await Promise.all(Array.from({ length: 10 }, replay));
  expect(outcomes.map((r) => r.status).sort()).toEqual([
    202,
    ...Array(9).fill(409),
  ]);
  expect(await WebhookEvent.findOne({ eventId })).toMatchObject({
    orderId,
    paymentId,
    status: "PENDING",
    cycle: 2,
    attemptCount: 0,
    recoveryCount: 0,
  });
  expect(await CreditGrant.countDocuments()).toBe(0);
  await processOne(shouldFail);
  await api
    .post(detail + "/replay")
    .send({ expectedCycle: 2 })
    .expect(409);
  const completed = (await api.get(detail).expect(200)).body;
  expect(completed).toMatchObject({
    status: "COMPLETED",
    cycle: 2,
    lastError: null,
    creditGrant: { orderId, paymentId, credits: 100 },
  });
  const timeline = (await api.get(attempts).expect(200)).body.items;
  expect(timeline.slice(0, 3)).toEqual(history);
  expect(timeline).toHaveLength(4);
  expect(timeline[3]).toMatchObject({
    cycle: 2,
    attemptNumber: 1,
    outcome: "SUCCEEDED",
  });
  const resent = await api
    .post(purchase + "/deliveries")
    .send({ scenario: "concurrent" })
    .expect(200);
  expect(
    resent.body.deliveries.map((d: { status: number }) => d.status),
  ).toEqual(Array(10).fill(200));
  expect(await processOne(shouldFail)).toBe(false);
  expect(await WebhookEvent.countDocuments()).toBe(1);
  expect(await ProcessingAttempt.countDocuments()).toBe(4);
  expect(
    (await api.get(root + "/credits/grants").query({ orderId })).body.total,
  ).toBe(1);
  expect((await api.get(balance).expect(200)).body).toMatchObject({
    grantCount: 1,
    purchasedCredits: 100,
  });
});

it("rejects an old replay request even if the next cycle has already failed", async () => {
  const api = await test.login();
  const { body } = await api
    .post(purchases)
    .send({ scenario: "wrong-amount" })
    .expect(201);
  const eventId = body.deliveries[0].eventId;
  const replay = () =>
    api
      .post(root + "/events/" + eventId + "/replay")
      .send({ expectedCycle: 1 });
  await processOne();
  await replay().expect(202);
  await processOne();
  await replay().expect(409);
  expect(await WebhookEvent.findOne({ eventId })).toMatchObject({
    status: "FAILED",
    cycle: 2,
  });
  expect(await CreditGrant.countDocuments()).toBe(0);
});

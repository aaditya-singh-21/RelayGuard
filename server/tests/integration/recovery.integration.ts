import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  CreditGrant,
  ProcessingAttempt,
  WebhookEvent,
} from "../../src/models/index.js";
import { createPurchase } from "../../src/simulator/purchase.js";
import { processOne } from "../../src/worker/process.js";
import { fulfil } from "../../src/worker/fulfilment.js";
import {
  claimOne,
  ownsLease,
  recordStart,
  recordFinish,
  release,
} from "../../src/worker/queue.js";
import { fixture } from "./harness.js";
import { prefix } from "./scope.js";

fixture();

async function child(
  checkpoint: "ack" | "claim" | "grant" | "resume" | "offline",
) {
  const script = fileURLToPath(new URL("./restart-child.ts", import.meta.url));
  const proc = spawn(
    process.execPath,
    ["--import", "tsx", script, prefix.slice(3, -1), checkpoint],
    {
      windowsHide: true,
      timeout: 15000,
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  const [code] = await once(proc, "close");
  expect(code, checkpoint).toBe(
    checkpoint === "resume" || checkpoint === "offline" ? 0 : 86,
  );
}

async function expire() {
  const update = await WebhookEvent.updateOne(
    { status: "PROCESSING" },
    { $set: { lockedUntil: new Date(0) } },
  );
  expect(update.matchedCount).toBe(1);
}

async function seed() {
  const { eventId, paymentId, orderId, amountPaise, currency } =
    await createPurchase("NORMAL");
  const payment = { eventId, paymentId, orderId, amountPaise, currency };
  await WebhookEvent.create(payment);
  return payment;
}

it("returns 503 for a signed delivery after the receiver disconnects", async () => {
  await child("offline");
  expect(await WebhookEvent.countDocuments()).toBe(0);
  expect(await CreditGrant.countDocuments()).toBe(0);
});

it.each(["ack", "claim", "grant"] as const)(
  "restarts a fresh process after abrupt exit at %s",
  async (checkpoint) => {
    await child(checkpoint);
    const event = await WebhookEvent.findOne().orFail();
    expect(event.status).toBe(checkpoint === "ack" ? "PENDING" : "PROCESSING");
    expect(await CreditGrant.countDocuments()).toBe(
      checkpoint === "grant" ? 1 : 0,
    );
    if (checkpoint !== "ack") await expire();
    await child("resume");
    if (checkpoint === "claim") {
      expect(await ProcessingAttempt.findOne()).toMatchObject({
        outcome: "INTERRUPTED",
        attemptNumber: 1,
      });
      expect(await processOne()).toBe(true);
    }
    expect(await WebhookEvent.findOne()).toMatchObject({
      status: "COMPLETED",
      eventId: event.eventId,
    });
    expect(await CreditGrant.countDocuments()).toBe(1);
    expect(await CreditGrant.findOne()).toMatchObject({
      orderId: event.orderId,
      credits: 100,
    });
  },
  60000,
);

it("allows one competing claim and rejects stale completion and rescheduling", async () => {
  await seed();
  const claims = await Promise.all(Array.from({ length: 5 }, () => claimOne()));
  expect(claims.filter(Boolean)).toHaveLength(1);
  const first = claims.find((c) => c !== null)!;
  await recordStart(first);
  await expire();
  const owner = (await claimOne())!;
  expect(owner.lockToken).not.toBe(first.lockToken);
  expect(await ownsLease(first)).toBe(false);
  expect(await release(first, { status: "COMPLETED" })).toBe(false);
  expect(
    await release(first, {
      status: "PENDING",
      nextAttemptAt: new Date(),
      lastError: { code: "MISSING_GRANT", message: "expired claim" },
    }),
  ).toBe(false);
  expect(await ownsLease(owner)).toBe(true);
  await expire();
  await processOne();
  expect(await ProcessingAttempt.findOne()).toMatchObject({
    outcome: "INTERRUPTED",
  });
  await processOne();
  expect(await WebhookEvent.findOne()).toMatchObject({
    status: "COMPLETED",
    attemptCount: 2,
  });
  expect(await CreditGrant.countDocuments()).toBe(1);
});

it("preserves finished history across a crash before event completion", async () => {
  const event = await seed();
  const claim = (await claimOne())!;
  await recordStart(claim);
  expect(await fulfil(event, () => ownsLease(claim))).toBe("SUCCEEDED");
  expect(await recordFinish(claim, "SUCCEEDED")).toBe(true);
  const history = await ProcessingAttempt.findOne().lean();
  await expire();
  await processOne();
  expect(await ProcessingAttempt.findOne().lean()).toEqual(history);
  expect(await WebhookEvent.findOne()).toMatchObject({ status: "COMPLETED" });
  expect(await CreditGrant.countDocuments()).toBe(1);
});

it.each([false, true])(
  "reclaims an abandoned final check without a fourth attempt, grant visible: %s",
  async (paid) => {
    const event = await seed();
    await WebhookEvent.updateOne(
      { eventId: event.eventId },
      { $set: { attemptCount: 2 } },
    );
    const claim = (await claimOne())!;
    await recordStart(claim);
    await expire();
    await processOne();
    expect(await ProcessingAttempt.findOne()).toMatchObject({
      attemptNumber: 3,
      outcome: "INTERRUPTED",
    });
    await expire();
    await claimOne();
    await expire();
    const final = (await claimOne())!;
    expect(final.recoveryCount).toBe(3);
    if (paid)
      await CreditGrant.create({
        orderId: event.orderId,
        paymentId: event.paymentId,
        userId: "demo_user",
        credits: 100,
      });
    await expire();
    await processOne();
    expect(await WebhookEvent.findOne()).toMatchObject({
      status: paid ? "COMPLETED" : "FAILED",
      attemptCount: 3,
      recoveryCount: 3,
    });
    expect(await ProcessingAttempt.countDocuments()).toBe(1);
    expect(await processOne()).toBe(false);
    expect(await CreditGrant.countDocuments()).toBe(paid ? 1 : 0);
  },
);

it.each(["orderId", "paymentId"] as const)(
  "enforces unique %s on competing inserts and flags conflicts",
  async (shared) => {
    const event = await seed();
    const grant = {
      orderId: event.orderId,
      paymentId: event.paymentId,
      userId: "demo_user",
      credits: 100,
    };
    const changed = shared === "orderId" ? "paymentId" : "orderId";
    const results = await Promise.allSettled(
      ["first", "second"].map((value) =>
        CreditGrant.create({ ...grant, [changed]: value }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: 11000 },
    });
    await processOne();
    expect(await WebhookEvent.findOne()).toMatchObject({
      status: "FAILED",
      lastError: { code: "GRANT_CONFLICT" },
      attemptCount: 1,
    });
    expect(await CreditGrant.countDocuments()).toBe(1);
  },
);

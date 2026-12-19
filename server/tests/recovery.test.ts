import { beforeEach, expect, it, vi } from "vitest";
import { processOne } from "../src/worker/process.js";

const db = vi.hoisted(() => ({
  claim: vi.fn(), owns: vi.fn(), release: vi.fn(), attempt: vi.fn(), history: vi.fn(),
  order: vi.fn(), grant: vi.fn(), insert: vi.fn(),
}));
vi.mock("../src/models/index.js", () => ({
  WebhookEvent: {
    findOneAndUpdate: () => ({ lean: db.claim }),
    exists: db.owns, updateOne: db.release,
  },
  ProcessingAttempt: {
    updateOne: db.attempt,
    findOne: (key: unknown) => ({ lean: () => db.history(key) }),
  },
  Order: { findOne: () => ({ lean: db.order }) },
  CreditGrant: { findOne: () => ({ lean: db.grant }), insertMany: db.insert },
}));

const event = {
  eventId: "evt", orderId: "order", paymentId: "pay", amountPaise: 49900,
  currency: "INR", cycle: 2, attemptCount: 3, recoveryCount: 0, updatedAt: new Date(),
};
const order = { ...event, userId: "user", credits: 100 };
const grant = { orderId: "order", paymentId: "pay", userId: "user", credits: 100 };
const changed = { acknowledged: true, matchedCount: 1 };
const closed = { ...changed, matchedCount: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  db.owns.mockResolvedValue(true);
  db.attempt.mockResolvedValue(changed);
  db.release.mockResolvedValue(changed);
  db.order.mockResolvedValue(order);
  db.grant.mockResolvedValue(null);
  db.history.mockResolvedValue({ outcome: "INTERRUPTED" });
});

it("finds a committed third insert after a lost acknowledgement and unavailable read", async () => {
  db.claim.mockResolvedValueOnce(null).mockResolvedValueOnce(event).mockResolvedValueOnce(event);
  db.insert.mockImplementationOnce(async () => {
    db.grant.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(grant);
    throw new Error("ack lost");
  });
  await processOne();
  expect(db.release).not.toHaveBeenCalled();
  db.attempt.mockResolvedValueOnce(changed).mockResolvedValueOnce(closed);
  db.history.mockResolvedValue({ outcome: "FAILED", errorCode: "TEMPORARY_ERROR" });
  await processOne();
  expect(db.release.mock.calls[0][1].$set.status).toBe("COMPLETED");
  expect(db.insert).toHaveBeenCalledTimes(1);
});

it("waits for a delayed third insert and rejects the original worker after reclaim", async () => {
  db.claim.mockResolvedValueOnce(null).mockResolvedValueOnce(event)
    .mockResolvedValueOnce(event).mockResolvedValueOnce({ ...event, recoveryCount: 1 });
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    db.insert.mockImplementationOnce(() => new Promise((done) => {
      finish = () => {
        db.grant.mockResolvedValue(grant);
        done({ acknowledged: true, insertedCount: 1 });
      };
      resolve();
    }));
  });
  const original = processOne();
  await started;
  await processOne();
  db.owns.mockResolvedValueOnce(false);
  finish();
  await original;
  expect(db.release).not.toHaveBeenCalled();
  db.attempt.mockResolvedValueOnce(changed).mockResolvedValueOnce(closed);
  await processOne();
  expect(db.release.mock.calls[0][1].$set.status).toBe("COMPLETED");
  expect(db.insert).toHaveBeenCalledTimes(1);
});

it.each([false, true])("recovers a permanent error after order creation (matching grant %s)", async (paid) => {
  const first = { ...event, attemptCount: 1 };
  db.claim.mockResolvedValueOnce(null).mockResolvedValueOnce(first).mockResolvedValueOnce(first);
  db.order.mockResolvedValueOnce(null);
  db.release.mockRejectedValueOnce(new Error("release failed"));
  await expect(processOne()).rejects.toThrow("release failed");
  const saved = db.attempt.mock.calls[1][1].$set;
  expect(saved).toMatchObject({ outcome: "FAILED", errorCode: "UNKNOWN_ORDER" });
  db.attempt.mockResolvedValueOnce(changed).mockResolvedValueOnce(closed);
  db.history.mockResolvedValue(saved);
  if (paid) db.grant.mockResolvedValue(grant);
  await processOne();
  expect(db.release.mock.calls[1][1].$set).toMatchObject(paid
    ? { status: "COMPLETED" }
    : { status: "FAILED", lastError: { code: "UNKNOWN_ORDER" } });
  expect(db.insert).not.toHaveBeenCalled();
});

it.each(["MISSING_GRANT", "TEMPORARY_ERROR"])(
  "bounds read-only checks and retries abandoned settlement with %s", async (code) => {
    if (code === "TEMPORARY_ERROR") db.grant.mockRejectedValue(new Error("offline"));
    db.attempt.mockResolvedValue(closed);
    db.release.mockRejectedValueOnce(new Error("lost settlement"));
    for (const recoveryCount of [0, 1]) {
      db.claim.mockResolvedValueOnce({ ...event, recoveryCount });
      await processOne();
      expect(db.release).not.toHaveBeenCalled();
    }
    db.claim.mockResolvedValueOnce({ ...event, recoveryCount: 2 });
    await expect(processOne()).rejects.toThrow("lost settlement");
    db.claim.mockResolvedValueOnce({ ...event, recoveryCount: 3 });
    await processOne();
    expect(db.release).toHaveBeenCalledTimes(2);
    for (const [filter, update] of db.release.mock.calls) {
      expect(filter.attemptCount).toBe(3);
      expect(update.$set).toMatchObject({ status: "FAILED", lastError: { code } });
    }
    expect(db.release.mock.calls[0][0].lockToken).not.toBe(db.release.mock.calls[1][0].lockToken);
    expect(db.insert).not.toHaveBeenCalled();
  },
);

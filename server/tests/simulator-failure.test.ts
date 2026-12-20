import { beforeEach, expect, it, vi } from "vitest";
import { shouldFail } from "../src/simulator/failure.js";
import { processOne } from "../src/worker/process.js";

const db = vi.hoisted(() => ({
  claim: vi.fn(), release: vi.fn(), order: vi.fn(), grant: vi.fn(), insert: vi.fn(),
  mode: vi.fn(), owns: vi.fn(),
}));
vi.mock("../src/simulator/purchase.js", () => ({
  SimulatorPurchase: { findOne: (filter: unknown) => ({ lean: () => db.mode(filter) }) },
}));
vi.mock("../src/models/index.js", () => ({
  WebhookEvent: {
    findOneAndUpdate: () => ({ lean: db.claim }), exists: db.owns, updateOne: db.release,
  },
  ProcessingAttempt: { updateOne: async () => ({ acknowledged: true, matchedCount: 1 }) },
  Order: { findOne: () => ({ lean: db.order }) },
  CreditGrant: { findOne: () => ({ lean: db.grant }), insertMany: db.insert },
}));

const event = {
  eventId: "evt", orderId: "order", paymentId: "pay", amountPaise: 49900,
  currency: "INR", cycle: 1, recoveryCount: 0, updatedAt: new Date(),
};
const order = { ...event, userId: "demo_user", credits: 100 };
beforeEach(() => {
  vi.resetAllMocks();
  db.owns.mockResolvedValue(true);
  db.order.mockResolvedValue(order);
  db.grant.mockResolvedValue(null);
  db.insert.mockResolvedValue({ acknowledged: true, insertedCount: 1 });
  db.release.mockResolvedValue({ acknowledged: true, matchedCount: 1 });
  db.mode.mockResolvedValue({ failureMode: "PERSISTENT" });
});
function due(attemptCount: number) {
  db.claim.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...event, attemptCount });
}

it.each(["TEMPORARY", "PERSISTENT"])("rechecks %s on the next durable attempt", async mode => {
  db.mode.mockResolvedValueOnce({ failureMode: mode })
    .mockResolvedValueOnce({ failureMode: mode === "TEMPORARY" ? mode : "NORMAL" });
  due(1);
  await processOne(shouldFail);
  expect(db.mode).toHaveBeenCalledWith({ orderId: event.orderId });
  expect(db.release.mock.calls[0][1].$set).toMatchObject({
    status: "RETRYING", lastError: { code: "TEMPORARY_ERROR" },
  });
  expect(db.insert).not.toHaveBeenCalled();
  due(2);
  await processOne(shouldFail);
  expect(db.mode).toHaveBeenCalledTimes(2);
  expect(db.insert).toHaveBeenCalledTimes(1);
  expect(db.release.mock.calls[1][1].$set.status).toBe("COMPLETED");
});

it("keeps final checks and expired leases read-only through exhaustion", async () => {
  for (const attempt of [1, 2, 3]) {
    due(attempt);
    await processOne(shouldFail);
  }
  expect(db.release).toHaveBeenCalledTimes(2);
  for (const recoveryCount of [0, 1, 2]) {
    db.claim.mockResolvedValueOnce({ ...event, attemptCount: 3, recoveryCount });
    await processOne(shouldFail);
  }
  expect(db.release.mock.calls[2][1].$set).toMatchObject({
    status: "FAILED", lastError: { code: "MISSING_GRANT" },
  });
  expect(db.mode).toHaveBeenCalledTimes(3);
  expect(db.insert).not.toHaveBeenCalled();
});

it("skips injection for permanent errors and matching grants", async () => {
  db.order.mockResolvedValueOnce(null);
  db.grant.mockResolvedValue(order);
  due(1);
  await processOne(shouldFail);
  due(1);
  await processOne(shouldFail);
  expect(db.release.mock.calls[0][1].$set.lastError.code).toBe("UNKNOWN_ORDER");
  expect(db.release.mock.calls[1][1].$set.status).toBe("COMPLETED");
  expect(db.mode).not.toHaveBeenCalled();
  expect(db.insert).not.toHaveBeenCalled();
});

it("leaves disabled mode and unrelated orders alone", async () => {
  due(1);
  await processOne();
  expect(db.mode).not.toHaveBeenCalled();
  db.mode.mockResolvedValue(null);
  due(1);
  await processOne(shouldFail);
  expect(db.insert).toHaveBeenCalledTimes(2);
});

it("checks the lease after the mode read before inserting", async () => {
  db.mode.mockImplementation(async () => {
    db.owns.mockResolvedValue(false);
    return null;
  });
  due(1);
  await processOne(shouldFail);
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.release).not.toHaveBeenCalled();
});

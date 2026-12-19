import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { processOne } from "../src/worker/process.js";

const db = vi.hoisted(() => ({
  claim: vi.fn(), exists: vi.fn(), release: vi.fn(), attempt: vi.fn(), fulfil: vi.fn(),
}));
vi.mock("../src/worker/fulfilment.js", () => ({ fulfil: db.fulfil }));
vi.mock("../src/models/index.js", () => ({
  WebhookEvent: {
    findOneAndUpdate: (...args: unknown[]) => ({ lean: () => db.claim(...args) }),
    exists: db.exists, updateOne: db.release,
  },
  ProcessingAttempt: {
    updateOne: db.attempt,
    findOne: () => ({ lean: async () => ({ outcome: "INTERRUPTED" }) }),
  },
}));

const now = new Date("2026-12-19T10:00:00Z");
const event = {
  eventId: "evt_A", cycle: 2, attemptCount: 1, recoveryCount: 0,
  updatedAt: new Date(now.getTime() - 30000), lockToken: "old",
};
const key = { eventId: event.eventId, cycle: 2, attemptNumber: 1 };
const changed = { acknowledged: true, matchedCount: 1 };
function due(attemptCount = 1) {
  db.claim.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...event, attemptCount });
}
function decision() {
  return db.release.mock.calls[0][1].$set;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.resetAllMocks();
  db.exists.mockResolvedValue(true);
  db.attempt.mockResolvedValue(changed);
  db.release.mockResolvedValue(changed);
  db.fulfil.mockResolvedValue("SUCCEEDED");
});
afterEach(() => { vi.useRealTimers(); });

it("stays idle with no expired or due events", async () => {
  db.claim.mockResolvedValue(null);
  expect(await processOne()).toBe(false);
  expect(db.attempt).not.toHaveBeenCalled();
  expect(db.fulfil).not.toHaveBeenCalled();
});

it("claims a due event for 30 seconds and finishes only the owned attempt", async () => {
  due();
  expect(await processOne()).toBe(true);
  const lockToken = db.claim.mock.calls[1][1].$set.lockToken;
  expect(lockToken).toEqual(expect.any(String));
  expect(db.claim).toHaveBeenNthCalledWith(2, {
    status: { $in: ["PENDING", "RETRYING"] }, nextAttemptAt: { $lte: now },
    attemptCount: { $lt: 3 }, recoveryCount: { $lt: 3 },
  }, {
    $set: { status: "PROCESSING", lockToken, lockedUntil: new Date(now.getTime() + 30000) },
    $inc: { attemptCount: 1 }, $unset: { nextAttemptAt: 1 },
  }, { sort: { nextAttemptAt: 1 }, returnDocument: "after" });
  expect(db.attempt).toHaveBeenNthCalledWith(1, key,
    { $setOnInsert: { startedAt: now, outcome: "STARTED" } }, { upsert: true });
  expect(db.attempt).toHaveBeenNthCalledWith(2, { ...key, outcome: "STARTED" },
    { $set: { outcome: "SUCCEEDED", finishedAt: now } });
  expect(db.release).toHaveBeenCalledWith({
    eventId: event.eventId, cycle: 2, attemptCount: 1, status: "PROCESSING",
    lockToken, lockedUntil: { $gt: now },
  }, {
    $set: { status: "COMPLETED" },
    $unset: { lockToken: 1, lockedUntil: 1, lastError: 1, nextAttemptAt: 1 },
  });
});

it.each([[1, 5000], [2, 10000]])("persists the retry after attempt %i", async (number, delay) => {
  due(number);
  db.fulfil.mockResolvedValue("TEMPORARY_ERROR");
  await processOne();
  expect(decision()).toMatchObject({
    status: "RETRYING", nextAttemptAt: new Date(now.getTime() + delay),
    lastError: { code: "TEMPORARY_ERROR" },
  });
  expect(db.attempt.mock.calls[1][1].$set).toMatchObject({
    outcome: "FAILED", errorCode: "TEMPORARY_ERROR",
  });
});

it.each(["UNKNOWN_ORDER", "GRANT_CONFLICT", "AMOUNT_MISMATCH", "CURRENCY_MISMATCH"])(
  "stops immediately on %s", async (code) => {
    due();
    db.fulfil.mockResolvedValue(code);
    await processOne();
    expect(decision()).toMatchObject({ status: "FAILED", lastError: { code } });
    expect(decision()).not.toHaveProperty("nextAttemptAt");
  },
);

it.each([["MISSING_GRANT", "WAIT"], ["TEMPORARY_ERROR", "WAIT"], ["SUCCEEDED", "COMPLETED"]])(
  "reconciles an uncertain third write with result %s", async (result, status) => {
    due(3);
    db.fulfil.mockResolvedValueOnce("TEMPORARY_ERROR").mockResolvedValueOnce(result);
    await processOne();
    expect(db.fulfil.mock.calls[1]).toHaveLength(1);
    if (status === "WAIT") expect(db.release).not.toHaveBeenCalled();
    else expect(decision().status).toBe(status);
  },
);

it("abandons a stale claim before it can close the attempt", async () => {
  due();
  db.exists.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await processOne();
  expect(db.attempt).toHaveBeenCalledTimes(1);
  expect(db.release).not.toHaveBeenCalled();
});

it("does not retry a rejected fenced update without its token", async () => {
  due();
  db.release.mockResolvedValue({ acknowledged: true, matchedCount: 0 });
  await processOne();
  expect(db.release).toHaveBeenCalledTimes(1);
});

it("leaves a claim recoverable if recording STARTED fails", async () => {
  due();
  db.attempt.mockRejectedValue(new Error("offline"));
  await expect(processOne()).rejects.toThrow("offline");
  expect(db.fulfil).not.toHaveBeenCalled();
  expect(db.release).not.toHaveBeenCalled();
});

it.each([["SUCCEEDED", "COMPLETED"], ["MISSING_GRANT", "FAILED"]])(
  "ends recovery at the limit even when history cannot be written (%s)", async (result, status) => {
    db.claim.mockResolvedValueOnce({ ...event, recoveryCount: 2 });
    db.attempt.mockRejectedValue(new Error("history unavailable"));
    db.fulfil.mockResolvedValue(result);
    await processOne();
    expect(db.fulfil.mock.calls[0]).toHaveLength(1);
    expect(decision().status).toBe(status);
  },
);

it("recovers an expired claim with a fresh token and repairs missing history", async () => {
  db.claim.mockResolvedValueOnce(event);
  db.fulfil.mockResolvedValue("MISSING_GRANT");
  await processOne();
  const token = db.claim.mock.calls[0][1][0].$set.lockToken;
  expect(token).not.toBe(event.lockToken);
  expect(db.claim).toHaveBeenCalledWith(
    { status: "PROCESSING", lockedUntil: { $lte: now } },
    [{ $set: { lockToken: token, lockedUntil: new Date(now.getTime() + 30000),
      recoveryCount: { $min: [3, { $add: ["$recoveryCount", 1] }] } } }],
    { sort: { lockedUntil: 1 }, returnDocument: "before", updatePipeline: true },
  );
  expect(db.attempt).toHaveBeenNthCalledWith(1, key,
    { $setOnInsert: { startedAt: event.updatedAt, outcome: "STARTED" } }, { upsert: true });
  expect(db.attempt).toHaveBeenNthCalledWith(2, { ...key, outcome: "STARTED" },
    { $set: { outcome: "INTERRUPTED", errorCode: "LEASE_EXPIRED", finishedAt: now } });
  expect(db.release.mock.calls[0][0].lockToken).toBe(token);
  expect(decision()).toMatchObject({ status: "PENDING", nextAttemptAt: now });
});

it.each([
  [3, 0, "SUCCEEDED", "COMPLETED"],
  [3, 2, "MISSING_GRANT", "FAILED"],
  [1, 2, "MISSING_GRANT", "FAILED"],
  [1, 2, "SUCCEEDED", "COMPLETED"],
  [1, 0, "GRANT_CONFLICT", "FAILED"],
] as const)("reconciles attempt %i after %i prior recoveries (%s)", async (
  attemptCount, recoveryCount, result, status,
) => {
  db.claim.mockResolvedValueOnce({ ...event, attemptCount, recoveryCount });
  db.attempt.mockResolvedValueOnce(changed).mockResolvedValueOnce({ ...changed, matchedCount: 0 });
  db.fulfil.mockResolvedValue(result);
  await processOne();
  expect(db.fulfil).toHaveBeenCalledTimes(1);
  expect(db.fulfil.mock.calls[0]).toHaveLength(1);
  expect(decision().status).toBe(status);
});

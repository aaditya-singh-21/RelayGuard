import request from "supertest";
import { beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { credentials, testAuth } from "./auth-helper.js";

const root = "/api/management";
const db = vi.hoisted(() => {
  function model() {
    return {
      find: vi.fn(), countDocuments: vi.fn(), findOne: vi.fn(), exists: vi.fn(),
      aggregate: vi.fn(), findOneAndUpdate: vi.fn(),
    };
  }
  return { WebhookEvent: model(), Order: model(), CreditGrant: model(), ProcessingAttempt: model() };
});
vi.mock("../src/models/index.js", () => db);
const { WebhookEvent: events, Order: orders, CreditGrant: grants, ProcessingAttempt: history } = db;
const payment = { eventId: "evt_1", orderId: "o", paymentId: "p", status: "FAILED",
  amountPaise: 10, currency: "INR", cycle: 1, attemptCount: 2, recoveryCount: 1 };
const grant = { orderId: "o", paymentId: "p", credits: 100, userId: "demo",
  createdAt: new Date("2026-01-02T00:00:00Z").toISOString() };
const one = (row: unknown) => ({ lean: async () => row });
function list(rows: unknown[]) {
  return { ...one(rows), sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis() };
}
beforeEach(() => {
  vi.resetAllMocks();
  for (const model of Object.values(db)) {
    model.find.mockReturnValue(list([]));
    model.findOne.mockReturnValue(one(null));
    model.countDocuments.mockResolvedValue(0);
    model.aggregate.mockResolvedValue([]);
    model.exists.mockResolvedValue(null);
  }
});

it("groups events and grants by their own creation dates and sums all-time balances", async () => {
  const api = await operator();
  events.aggregate.mockResolvedValue([{ _id: "FAILED", count: 2 }]);
  const totals = { grantCount: 1, purchasedCredits: 100 };
  grants.aggregate.mockResolvedValueOnce([{ _id: null, ...totals }]);
  const from = "2026-01-01T00:00:00Z";
  await api.get(reads[0] + "?from=" + from).expect(200, {
    events: { PENDING: 0, PROCESSING: 0, RETRYING: 0, FAILED: 2, COMPLETED: 0 }, ...totals,
  });
  for (const model of [events, grants]) {
    expect(model.aggregate.mock.calls[0][0][0]).toEqual({ $match: { createdAt: { $gte: new Date(from) } } });
  }
  await api.get(reads[5]).expect(200, { userId: "demo", purchasedCredits: 0, grantCount: 0 });
  expect(grants.aggregate.mock.calls[1][0]).toEqual([{ $match: { userId: "demo" } },
    { $group: { _id: null, grantCount: { $sum: 1 }, purchasedCredits: { $sum: "$credits" } } }]);
});

it("paginates matching events and grants with stable sorting and public fields", async () => {
  const api = await operator();
  await api.get(reads[1]).expect(200, { items: [], page: 1, pageSize: 25, total: 0 });
  const rows = list([{ ...payment, lockToken: "secret", raw: "private" }]);
  events.find.mockReturnValue(rows);
  events.countDocuments.mockResolvedValue(4);
  await api.get(reads[1] + "?status=FAILED&page=2&pageSize=3").expect(200, {
    items: [{ ...payment, nextAttemptAt: null, lastError: null }], page: 2, pageSize: 3, total: 4,
  });
  expect(rows.sort).toHaveBeenCalledWith({ createdAt: -1, eventId: 1 });
  expect(rows.skip).toHaveBeenCalledWith(3);
  expect(rows.limit).toHaveBeenCalledWith(3);
  expect(events.countDocuments).toHaveBeenLastCalledWith({ status: "FAILED" });
  const ledger = list([{ ...grant, _id: "private" }]);
  grants.find.mockReturnValue(ledger);
  grants.countDocuments.mockResolvedValue(1);
  await api.get(reads[4] + "?userId=demo&orderId=o&paymentId=p").expect(200,
    { items: [grant], page: 1, pageSize: 25, total: 1 });
  expect(ledger.sort).toHaveBeenCalledWith({ createdAt: -1, orderId: 1 });
  expect(grants.countDocuments).toHaveBeenCalledWith({ userId: "demo", orderId: "o", paymentId: "p" });
  expect(grants.find.mock.calls[0][0]).toEqual(grants.countDocuments.mock.calls[0][0]);
});

it("looks up the original order and exact grant even on failed events", async () => {
  const api = await operator();
  await api.get(event).expect(404);
  const lastError = { code: "AMOUNT_MISMATCH", message: "Payment amount differs from the order." };
  events.findOne.mockReturnValue(one({ ...payment, lockToken: "private", lastError: { ...lastError, stack: "private" } }));
  const detail = { ...payment, lastError, nextAttemptAt: null };
  await api.get(event).expect(200, { ...detail, order: null, creditGrant: null });
  const order = { orderId: "o", amountPaise: 20, createdAt: "2026-01-01T00:00:00.000Z" };
  orders.findOne.mockReturnValue(one({ ...order, _id: 42 }));
  grants.findOne.mockImplementation(filter => one(filter.paymentId === "p" ? null : { ...grant, paymentId: "other" }));
  await api.get(event).expect(200, { ...detail, order, creditGrant: null });
  expect(grants.findOne.mock.calls[1][0]).toEqual({ orderId: "o", paymentId: "p" });
  grants.findOne.mockReturnValue(one(grant));
  await api.get(event).expect(200, { ...detail, order, creditGrant: grant });
  orders.findOne.mockImplementation(() => { throw new Error("private"); });
  await api.get(event).expect(503, { error: "Storage unavailable" });
});

it("distinguishes missing events from empty history and orders attempts", async () => {
  const api = await operator();
  await api.get(reads[3]).expect(404);
  history.countDocuments.mockResolvedValue(0);
  events.exists.mockResolvedValue({ _id: 1 });
  await api.get(reads[3]).expect(200, { items: [], page: 1, pageSize: 25, total: 0 });
  const attempt = { eventId: "evt_1", cycle: 2, attemptNumber: 1, outcome: "STARTED" };
  const rows = list([{ ...attempt, _id: 1 }]);
  history.find.mockReturnValue(rows);
  history.countDocuments.mockResolvedValue(1);
  await api.get(reads[3] + "?cycle=2").expect(200, {
    items: [{ ...attempt, errorCode: null, finishedAt: null }], page: 1, pageSize: 25, total: 1,
  });
  expect(history.countDocuments).toHaveBeenLastCalledWith({ eventId: "evt_1", cycle: 2 });
  expect(rows.sort).toHaveBeenCalledWith({ cycle: 1, attemptNumber: 1 });
});
const event = root + "/events/evt_1";
const replay = event + "/replay";

function mockReplay(status: string) {
  const row: Record<string, unknown> = { ...payment, status, lastError: { code: "TEMPORARY_ERROR" },
    lockToken: "private", lockedUntil: new Date() };
  events.exists.mockResolvedValue({ _id: 1 });
  events.findOneAndUpdate.mockImplementation((filter, update) => {
    if (!Object.entries(filter).every(([key, value]) => row[key] === value)) return one(null);
    Object.assign(row, update.$set);
    row.cycle = Number(row.cycle) + update.$inc.cycle;
    for (const key of Object.keys(update.$unset)) delete row[key];
    return one({ ...row });
  });
  return row;
}

it("queues exactly one replay for competing requests and preserves payment facts", async () => {
  const api = await operator();
  const row = mockReplay("FAILED");
  const start = Date.now();
  const responses = await Promise.all([1, 2].map(() => api.post(replay).send({ expectedCycle: 1 })));
  expect(responses.map(r => r.status).sort()).toEqual([202, 409]);
  const queued = { eventId: "evt_1", status: "PENDING", cycle: 2, attemptCount: 0, recoveryCount: 0 };
  expect(responses.find(r => r.status === 202)?.body).toEqual(queued);
  expect(responses.find(r => r.status === 409)?.body).toEqual({ error: "Event is not replayable" });
  expect(events.findOneAndUpdate).toHaveBeenCalledTimes(2);
  for (const [filter, update, options] of events.findOneAndUpdate.mock.calls) {
    expect(filter).toEqual({ eventId: "evt_1", status: "FAILED", cycle: 1 });
    expect(update).toEqual({
      $inc: { cycle: 1 },
      $set: { status: "PENDING", attemptCount: 0, recoveryCount: 0, nextAttemptAt: expect.any(Date) },
      $unset: { lastError: 1, lockToken: 1, lockedUntil: 1 },
    });
    expect(options).toMatchObject({ returnDocument: "after", upsert: false });
  }
  expect(row).toEqual({ ...payment, ...queued, nextAttemptAt: expect.any(Date) });
  expect(Number(row.nextAttemptAt)).toBeGreaterThanOrEqual(start);
  expect(Number(row.nextAttemptAt)).toBeLessThanOrEqual(Date.now());
  expect(events.exists).toHaveBeenCalledTimes(1);
  for (const model of [orders, grants, history]) {
    for (const method of Object.values(model)) expect(method).not.toHaveBeenCalled();
  }
});

it.each(["PENDING", "PROCESSING", "RETRYING", "COMPLETED", "FAILED"])(
  "preserves %s events when state or cycle is ineligible", async status => {
    const api = await operator();
    const row = mockReplay(status);
    const before = { ...row };
    await api.post(replay).send({ expectedCycle: status === "FAILED" ? 2 : 1 })
      .expect(409, { error: "Event is not replayable" });
    expect(row).toEqual(before);
  },
);

it("distinguishes missing events from write and lookup failures", async () => {
  const api = await operator();
  const send = () => api.post(replay).send({ expectedCycle: 1 });
  events.findOneAndUpdate.mockReturnValue(one(null));
  await send().expect(404, { error: "Event not found" });
  expect(events.exists).toHaveBeenCalledWith({ eventId: "evt_1" });
  events.exists.mockRejectedValue(new Error("private"));
  await send().expect(503, { error: "Storage unavailable" });
  events.findOneAndUpdate.mockImplementation(() => { throw new Error("private"); });
  await send().expect(503, { error: "Storage unavailable" });
  expect(events.exists).toHaveBeenCalledTimes(2);
});
const reads = [root + "/dashboard", root + "/events", event, event + "/attempts",
  root + "/credits/grants", root + "/credits/balances/demo"];
function client(ready = true) {
  return request.agent(createApp(() => ready, "test", testAuth()));
}
async function operator(ready = true) {
  const api = client(ready);
  const login = await api.post("/api/auth/login").send(credentials).expect(200);
  return api.set("X-CSRF-Token", login.body.csrfToken);
}

it("requires a session for every operation and CSRF for replay", async () => {
  const api = client();
  for (const path of reads) await api.get(path).expect(401);
  await api.post(replay).send({ expectedCycle: 1 }).expect(401);
  await api.post("/api/auth/login").send(credentials).expect(200);
  await api.post(replay).send({ expectedCycle: 1 }).expect(403);
  await api.post(replay).set("X-CSRF-Token", "bad").send({ expectedCycle: 1 }).expect(403);
});

it("checks readiness after authentication", async () => {
  const api = await operator(false);
  for (const path of reads) await api.get(path).expect(503, { error: "Storage unavailable" });
  await api.post(replay).send({ expectedCycle: 1 }).expect(503);
});

it("rejects invalid filters, paths and replay bodies", async () => {
  const api = await operator();
  for (const path of [
    "/events?status[$ne]=FAILED", "/events?status=bad", "/events?orderId=a&orderId=b",
    "/events?page=0", "/events?page=1.5", "/events?pageSize=101", "/events?q=",
    "/events?q=" + "a".repeat(129), "/events?q=%00", "/events/bad.id", "/events/a?extra=1",
    "/events/a/attempts?cycle=0", "/credits/balances/%20", "/credits/grants?userId=%20",
    "/dashboard?from=bad", "/dashboard?from=2026-01-02T00:00:00Z&to=2026-01-01T00:00:00Z",
  ]) await api.get(root + path).expect(400);
  for (const expectedCycle of [0, -1, 1.5, "1", [1], { $gt: 0 }, Number.MAX_SAFE_INTEGER]) {
    await api.post(replay).send({ expectedCycle }).expect(400);
  }
  await api.post(replay).send({ expectedCycle: 1, extra: true }).expect(400);
  await api.post(replay + "?x=1").send({ expectedCycle: 1 }).expect(400);
  await api.post(replay).send("expectedCycle=1").expect(400);
});

import { beforeEach, expect, it, vi } from "vitest";
import { fulfil } from "../src/worker/fulfilment.js";

const db = vi.hoisted(() => ({
  order: vi.fn(),
  grant: vi.fn(),
  insert: vi.fn(),
}));
vi.mock("../src/models/index.js", () => ({
  Order: { findOne: (filter: unknown) => ({ lean: () => db.order(filter) }) },
  CreditGrant: {
    findOne: (filter: unknown) => ({ lean: () => db.grant(filter) }),
    insertMany: db.insert,
  },
}));

const event = {
  eventId: "evt_A", orderId: "order_456", paymentId: "pay_123",
  amountPaise: 49900, currency: "INR",
};
const order = {
  orderId: event.orderId, amountPaise: 49900, currency: "INR",
  userId: "user_001", credits: 100,
};
const grant = {
  orderId: order.orderId, paymentId: event.paymentId,
  userId: order.userId, credits: order.credits,
};
const ownsLease = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  db.order.mockResolvedValue(order);
  db.grant.mockResolvedValue(null);
  ownsLease.mockResolvedValue(true);
  db.insert.mockResolvedValue({ acknowledged: true, insertedCount: 1 });
});

it("uses the stored purchase terms for a confirmed grant", async () => {
  await expect(fulfil(event, ownsLease)).resolves.toBe("SUCCEEDED");
  expect(db.order).toHaveBeenCalledWith({ orderId: event.orderId });
  expect(db.insert).toHaveBeenCalledWith([grant], { rawResult: true });
});

it.each([
  [null, "UNKNOWN_ORDER"],
  [{ ...order, amountPaise: 1 }, "AMOUNT_MISMATCH"],
  [{ ...order, currency: "USD" }, "CURRENCY_MISMATCH"],
] as const)("rejects invalid purchase terms %j", async (stored, code) => {
  db.order.mockResolvedValue(stored);
  expect(await fulfil(event, ownsLease)).toBe(code);
  expect(db.insert).not.toHaveBeenCalled();
});

it("recognises a second delivery for the same purchase", async () => {
  db.grant.mockResolvedValue(grant);
  expect(await fulfil({ ...event, eventId: "evt_B" }, ownsLease)).toBe("SUCCEEDED");
  expect(db.grant).toHaveBeenCalledWith({
    $or: [{ orderId: event.orderId }, { paymentId: event.paymentId }],
  });
  expect(db.insert).not.toHaveBeenCalled();
});

it.each(["orderId", "paymentId", "userId", "credits"])(
  "rejects a grant with different %s", async (key) => {
    db.grant.mockResolvedValue({ ...grant, [key]: "different" });
    expect(await fulfil(event, ownsLease)).toBe("GRANT_CONFLICT");
    expect(db.insert).not.toHaveBeenCalled();
  },
);

it.each([
  [grant, "SUCCEEDED"],
  [{ ...grant, credits: 200 }, "GRANT_CONFLICT"],
  [null, "TEMPORARY_ERROR"],
] as const)("rechecks the ledger after a concurrent insert %j", async (winner, code) => {
  db.insert.mockRejectedValue({ code: 11000 });
  db.grant.mockResolvedValueOnce(null).mockResolvedValueOnce(winner);
  expect(await fulfil(event, ownsLease)).toBe(code);
});

it("does not insert during reconciliation or after losing the lease", async () => {
  expect(await fulfil(event)).toBe("MISSING_GRANT");
  ownsLease.mockResolvedValue(false);
  expect(await fulfil(event, ownsLease)).toBe("LEASE_LOST");
  expect(db.insert).not.toHaveBeenCalled();
  db.grant.mockResolvedValue(grant);
  expect(await fulfil(event)).toBe("SUCCEEDED");
});

it("does not confirm uncertain writes or failed reads", async () => {
  db.insert.mockResolvedValue({ acknowledged: false, insertedCount: 1 });
  expect(await fulfil(event, ownsLease)).toBe("TEMPORARY_ERROR");
  db.order.mockRejectedValue(new Error("offline"));
  expect(await fulfil(event, ownsLease)).toBe("TEMPORARY_ERROR");
});

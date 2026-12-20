import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { describe, expect, it } from "vitest";
import { Order } from "../../src/models/index.js";
import { claimOne } from "../../src/worker/queue.js";
import { validated } from "./config.js";
import { cleanup, fixture } from "./harness.js";
import { prefix } from "./scope.js";

const base = { NODE_ENV: "test", MONGODB_URI: "mongodb://localhost/dev" };
it.each([
  undefined,
  "invalid",
  "mongodb://localhost/dev",
  "mongodb://localhost/demo",
  "mongodb://localhost/app_test?w=0",
  "mongodb://localhost/app%5Ftest",
])("rejects unsafe test configuration %#", (value) => {
  expect(() => validated({ ...base, MONGODB_TEST_URI: value })).toThrow();
});
it("rejects non-test environments and equal database targets before connection", () => {
  const uri = "mongodb://localhost/app_test";
  expect(() =>
    validated({ ...base, NODE_ENV: "development", MONGODB_TEST_URI: uri }),
  ).toThrow();
  expect(() =>
    validated({ ...base, MONGODB_URI: uri, MONGODB_TEST_URI: uri }),
  ).toThrow();
  expect(validated({ ...base, MONGODB_TEST_URI: uri }).name).toBe("app_test");
});

describe("live fixture isolation", () => {
  fixture();
  it("initializes actual unique, schedule, user and session TTL indexes", async () => {
    const indexes = (name: string) =>
      mongoose.connection.db!.collection(prefix + name).indexes();
    const unique = (key: Record<string, number>) =>
      expect.objectContaining({ key, unique: true });
    expect(await indexes("webhook_events")).toEqual(
      expect.arrayContaining([
        unique({ eventId: 1 }),
        expect.objectContaining({ key: { status: 1, nextAttemptAt: 1 } }),
        expect.objectContaining({ key: { status: 1, lockedUntil: 1 } }),
      ]),
    );
    expect(await indexes("orders")).toContainEqual(unique({ orderId: 1 }));
    expect(await indexes("processing_attempts")).toContainEqual(
      unique({ eventId: 1, cycle: 1, attemptNumber: 1 }),
    );
    const grants = await indexes("credit_grants");
    expect(grants).toEqual(
      expect.arrayContaining([
        unique({ orderId: 1 }),
        unique({ paymentId: 1 }),
      ]),
    );
    expect(grants.find((index) => index.key.userId === 1)).toBeDefined();
    expect(grants.find((index) => index.key.userId === 1)?.unique).not.toBe(
      true,
    );
    expect(await indexes("simulator_purchases")).toEqual(
      expect.arrayContaining([
        unique({ orderId: 1 }),
        unique({ paymentId: 1 }),
        unique({ eventId: 1 }),
      ]),
    );
    expect(await indexes("operator_sessions")).toContainEqual(
      expect.objectContaining({ key: { expires: 1 }, expireAfterSeconds: 0 }),
    );
  });

  it("leaves another queue untouched during claims and cleanup", async () => {
    const sentinel = mongoose.connection.db!.collection(
      prefix + "sentinel_" + randomUUID(),
    );
    const _id = new mongoose.Types.ObjectId();
    const row = {
      _id,
      eventId: randomUUID(),
      status: "PENDING",
      nextAttemptAt: new Date(0),
      attemptCount: 0,
      recoveryCount: 0,
    };
    try {
      await sentinel.insertOne(row);
      await Order.create({
        orderId: randomUUID(),
        userId: randomUUID(),
        credits: 100,
        amountPaise: 49900,
        currency: "INR",
      });
      expect(await claimOne()).toBeNull();
      await cleanup();
      expect(await Order.countDocuments()).toBe(0);
      expect(await sentinel.findOne({ _id })).toEqual(row);
    } finally {
      await sentinel.deleteOne({ _id });
      if ((await sentinel.countDocuments()) === 0) await sentinel.drop();
    }
  });
});

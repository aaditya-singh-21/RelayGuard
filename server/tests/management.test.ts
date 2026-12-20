import { expect, it } from "vitest";
import { eventFilter, dateFilter } from "../src/management/reads.js";
import { events, grants } from "../src/management/validation.js";

it("combines exact filters, half-open dates and literal search across identifiers", () => {
  const from = new Date("2026-01-01T00:00:00Z");
  const to = new Date("2026-02-01T00:00:00Z");
  const exact = { status: "FAILED", orderId: "o", paymentId: "p" };
  const query = events.parse({ ...exact, from: from.toISOString(), to: to.toISOString(), q: "a.*[b]" });
  const literal = /a\.\*\[b\]/i;
  expect(eventFilter(query)).toEqual({
    ...exact, createdAt: { $gte: from, $lt: to },
    $or: [{ eventId: literal }, { paymentId: literal }, { orderId: literal }],
  });
  expect(dateFilter({ from })).toEqual({ createdAt: { $gte: from } });
  expect(dateFilter({ to })).toEqual({ createdAt: { $lt: to } });
  expect(eventFilter(events.parse({}))).toEqual({});
});

it("bounds page offsets and accepts the maximum page size", () => {
  expect(grants.parse({ pageSize: "100" })).toEqual({ page: 1, pageSize: 100 });
  expect(events.safeParse({ page: String(Number.MAX_SAFE_INTEGER) }).success).toBe(false);
});

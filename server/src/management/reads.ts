import type { InferSchemaType } from "mongoose";
import type { z } from "zod";
import { CreditGrant, Order, ProcessingAttempt, WebhookEvent } from "../models/index.js";
import type * as input from "./validation.js";

type Events = z.infer<typeof input.events>;
// Mongoose omits createdAt from inferred types for these creation-only timestamps.
type GrantRow = InferSchemaType<typeof CreditGrant.schema> & { createdAt: Date };
type OrderRow = InferSchemaType<typeof Order.schema> & { createdAt: Date };
type Page = { page: number; pageSize: number };
const eventFields = "eventId paymentId orderId amountPaise currency status cycle attemptCount recoveryCount nextAttemptAt lastError.code lastError.message createdAt updatedAt -_id";
const grantFields = "orderId paymentId userId credits createdAt -_id";

export function dateFilter({ from, to }: input.Range) {
  if (!from && !to) return {};
  return { createdAt: { ...(from && { $gte: from }), ...(to && { $lt: to }) } };
}

export function eventFilter(query: Events) {
  const { status, paymentId, orderId, q } = query;
  const exact = { ...(status && { status }), ...(paymentId && { paymentId }), ...(orderId && { orderId }) };
  const filter = { ...dateFilter(query), ...exact };
  if (!q) return filter;
  const literal = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return { ...filter, $or: [{ eventId: literal }, { paymentId: literal }, { orderId: literal }] };
}

async function totals(match: object) {
  const [row] = await CreditGrant.aggregate<{ grantCount: number; purchasedCredits: number }>([
    { $match: match },
    { $group: { _id: null, grantCount: { $sum: 1 }, purchasedCredits: { $sum: "$credits" } } },
  ]);
  return { grantCount: row?.grantCount ?? 0, purchasedCredits: row?.purchasedCredits ?? 0 };
}

export async function balance(userId: string) {
  return { userId, ...await totals({ userId }) };
}

export async function dashboard(range: input.Range) {
  const events = { PENDING: 0, PROCESSING: 0, RETRYING: 0, FAILED: 0, COMPLETED: 0 };
  const filter = dateFilter(range);
  const [groups, credits] = await Promise.all([
    WebhookEvent.aggregate<{ _id: keyof typeof events; count: number }>([
      { $match: filter }, { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    totals(filter),
  ]);
  for (const group of groups) events[group._id] = group.count;
  return { events, ...credits };
}

function publicEvent(row: InferSchemaType<typeof WebhookEvent.schema>) {
  const { eventId, paymentId, orderId, amountPaise, currency, status, cycle, attemptCount,
    recoveryCount, nextAttemptAt, lastError, createdAt, updatedAt } = row;
  return { eventId, paymentId, orderId, amountPaise, currency, status, cycle, attemptCount,
    recoveryCount, nextAttemptAt: nextAttemptAt ?? null, createdAt, updatedAt,
    lastError: lastError ? { code: lastError.code, message: lastError.message } : null };
}

function publicGrant(row: GrantRow) {
  const { orderId, paymentId, userId, credits, createdAt } = row;
  return { orderId, paymentId, userId, credits, createdAt };
}

function offset({ page, pageSize }: Page) {
  return (page - 1) * pageSize;
}

export async function events(query: Events) {
  const { page, pageSize } = query;
  const filter = eventFilter(query);
  const [rows, total] = await Promise.all([
    WebhookEvent.find(filter, eventFields).sort({ createdAt: -1, eventId: 1 })
      .skip(offset(query)).limit(pageSize).lean(),
    WebhookEvent.countDocuments(filter),
  ]);
  return { items: rows.map(publicEvent), page, pageSize, total };
}

export async function detail(eventId: string) {
  const row = await WebhookEvent.findOne({ eventId }, eventFields).lean();
  if (!row) return null;
  const { orderId, paymentId } = row;
  const [order, grant] = await Promise.all([
    Order.findOne({ orderId }, "orderId userId amountPaise currency credits createdAt -_id").lean<OrderRow | null>(),
    CreditGrant.findOne({ orderId, paymentId }, grantFields).lean<GrantRow | null>(),
  ]);
  return {
    ...publicEvent(row),
    order: order ? { orderId: order.orderId, userId: order.userId, amountPaise: order.amountPaise,
      currency: order.currency, credits: order.credits, createdAt: order.createdAt } : null,
    creditGrant: grant ? publicGrant(grant) : null,
  };
}

export async function grants(query: z.infer<typeof input.grants>) {
  const { page, pageSize, from, to, ...exact } = query;
  const filter = { ...exact, ...dateFilter({ from, to }) };
  const [rows, total] = await Promise.all([
    CreditGrant.find(filter, grantFields).sort({ createdAt: -1, orderId: 1 })
      .skip(offset(query)).limit(pageSize).lean<GrantRow[]>(),
    CreditGrant.countDocuments(filter),
  ]);
  return { items: rows.map(publicGrant), page, pageSize, total };
}

export async function attempts(eventId: string, query: z.infer<typeof input.attempts>) {
  if (!await WebhookEvent.exists({ eventId })) return null;
  const { page, pageSize, cycle } = query;
  const filter = { eventId, ...(cycle && { cycle }) };
  const fields = "eventId cycle attemptNumber outcome errorCode startedAt finishedAt -_id";
  const [rows, total] = await Promise.all([
    ProcessingAttempt.find(filter, fields).sort({ cycle: 1, attemptNumber: 1 })
      .skip(offset(query)).limit(pageSize).lean(),
    ProcessingAttempt.countDocuments(filter),
  ]);
  const items = rows.map(row => ({
    eventId: row.eventId, cycle: row.cycle, attemptNumber: row.attemptNumber, outcome: row.outcome,
    errorCode: row.errorCode ?? null, startedAt: row.startedAt, finishedAt: row.finishedAt ?? null,
  }));
  return { items, page, pageSize, total };
}

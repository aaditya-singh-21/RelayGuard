import { randomUUID } from "node:crypto";
import { ProcessingAttempt, WebhookEvent } from "../models/index.js";
import type { Result } from "./fulfilment.js";
import type { PaymentEvent } from "../webhooks/payment.js";

const leaseMs = 30_000;
export const maxAttempts = 3;
export const maxRecoveries = 3;

export type Claim = PaymentEvent & {
  cycle: number;
  attemptCount: number;
  recoveryCount: number;
  lockToken: string;
  startedAt: Date;
  recovering: boolean;
};

export async function claimOne(): Promise<Claim | null> {
  const now = new Date();
  const lockToken = randomUUID();
  const lease = { lockToken, lockedUntil: new Date(now.getTime() + leaseMs) };

  // Keep the previous timestamp for crashes before STARTED was recorded.
  const expired = await WebhookEvent.findOneAndUpdate(
    { status: "PROCESSING", lockedUntil: { $lte: now } },
    // An abandoned final settlement still needs a new owner, never a new budget.
    [{ $set: {
      ...lease,
      recoveryCount: { $min: [maxRecoveries, { $add: ["$recoveryCount", 1] }] },
    } }],
    { sort: { lockedUntil: 1 }, returnDocument: "before", updatePipeline: true },
  ).lean();
  if (expired) {
    return {
      ...expired, lockToken, recovering: true, startedAt: expired.updatedAt,
      recoveryCount: Math.min(maxRecoveries, expired.recoveryCount + 1),
    };
  }

  const startedAt = new Date();
  const due = await WebhookEvent.findOneAndUpdate(
    {
      status: { $in: ["PENDING", "RETRYING"] },
      nextAttemptAt: { $lte: startedAt },
      attemptCount: { $lt: maxAttempts },
      recoveryCount: { $lt: maxRecoveries },
    },
    {
      $set: { status: "PROCESSING", lockToken, lockedUntil: new Date(startedAt.getTime() + leaseMs) },
      $inc: { attemptCount: 1 },
      $unset: { nextAttemptAt: 1 },
    },
    { sort: { nextAttemptAt: 1 }, returnDocument: "after" },
  ).lean();
  return due ? { ...due, lockToken, recovering: false, startedAt } : null;
}

function owned({ eventId, cycle, attemptCount, lockToken }: Claim) {
  return {
    eventId, cycle, attemptCount, lockToken, status: "PROCESSING" as const,
    lockedUntil: { $gt: new Date() },
  };
}

export async function ownsLease(claim: Claim) {
  return Boolean(await WebhookEvent.exists(owned(claim)));
}

function attemptKey({ eventId, cycle, attemptCount }: Claim) {
  return { eventId, cycle, attemptNumber: attemptCount };
}

export async function recordedFailure(claim: Claim): Promise<Exclude<Result, "LEASE_LOST"> | undefined> {
  const attempt = await ProcessingAttempt.findOne(attemptKey(claim)).lean();
  if (!attempt) throw new Error("Missing attempt history");
  if (attempt.outcome !== "FAILED") return;
  const code = attempt.errorCode;
  if (code === "UNKNOWN_ORDER" || code === "AMOUNT_MISMATCH" ||
      code === "CURRENCY_MISMATCH" || code === "GRANT_CONFLICT") return code;
}

export async function recordStart(claim: Claim) {
  // A recovery can fill a missing row, but must never reopen an existing one.
  const result = await ProcessingAttempt.updateOne(
    attemptKey(claim),
    { $setOnInsert: { startedAt: claim.startedAt, outcome: "STARTED" } },
    { upsert: true },
  );
  if (!result.acknowledged) throw new Error("Unconfirmed attempt");
}

export async function recordFinish(
  claim: Claim,
  outcome: "INTERRUPTED" | "SUCCEEDED" | "FAILED",
  errorCode?: string,
) {
  const result = await ProcessingAttempt.updateOne(
    { ...attemptKey(claim), outcome: "STARTED" },
    { $set: { outcome, finishedAt: new Date(), errorCode } },
  );
  if (!result.acknowledged) throw new Error("Unconfirmed attempt outcome");
  return result.matchedCount === 1;
}

type Decision =
  | { status: "COMPLETED" }
  | { status: "FAILED"; lastError: { code: string; message: string } }
  | { status: "PENDING" | "RETRYING"; nextAttemptAt: Date; lastError: { code: string; message: string } };

export async function release(claim: Claim, decision: Decision) {
  const result = await WebhookEvent.updateOne(owned(claim), {
    $set: decision,
    $unset: {
      lockToken: 1, lockedUntil: 1,
      ...("nextAttemptAt" in decision ? {} : { nextAttemptAt: 1 }),
      ...(decision.status === "COMPLETED" ? { lastError: 1 } : {}),
    },
  });
  if (!result.acknowledged) throw new Error("Unconfirmed event update");
  return result.matchedCount === 1;
}

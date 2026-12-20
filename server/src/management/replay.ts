import { WebhookEvent } from "../models/index.js";

export const conflict = Symbol("Event is not replayable");

export async function replay(eventId: string, expectedCycle: number) {
  const updated = await WebhookEvent.findOneAndUpdate(
    { eventId, status: "FAILED", cycle: expectedCycle },
    {
      $inc: { cycle: 1 },
      $set: { status: "PENDING", attemptCount: 0, recoveryCount: 0, nextAttemptAt: new Date() },
      $unset: { lastError: 1, lockToken: 1, lockedUntil: 1 },
    },
    {
      returnDocument: "after", upsert: false,
      projection: "eventId status cycle attemptCount recoveryCount -_id",
    },
  ).lean();
  // Only classify a failed match. Never retry against a newer cycle.
  if (!updated) return await WebhookEvent.exists({ eventId }) ? conflict : null;
  const { status, cycle, attemptCount, recoveryCount } = updated;
  return { eventId: updated.eventId, status, cycle, attemptCount, recoveryCount };
}

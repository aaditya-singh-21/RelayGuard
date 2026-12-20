import { logger } from "../config/logger.js";
import { fulfil, type Result } from "./fulfilment.js";
import {
  claimOne, maxAttempts, maxRecoveries, ownsLease, recordStart, recordFinish,
  recordedFailure, release, type Claim,
} from "./queue.js";

const messages = {
  UNKNOWN_ORDER: "Order not found.",
  AMOUNT_MISMATCH: "Payment amount differs from the order.",
  CURRENCY_MISMATCH: "Payment currency differs from the order.",
  GRANT_CONFLICT: "A ledger entry conflicts with this purchase.",
  TEMPORARY_ERROR: "Could not confirm fulfilment.",
  MISSING_GRANT: "Lease expired without a matching grant.",
};

async function settle(claim: Claim, result: Exclude<Result, "LEASE_LOST">) {
  if (result === "SUCCEEDED") return release(claim, { status: "COMPLETED" });

  // Leave PROCESSING until expiry. Only recovery can claim it, without inserting.
  if (claim.attemptCount >= maxAttempts && claim.recoveryCount < maxRecoveries &&
      (result === "TEMPORARY_ERROR" || result === "MISSING_GRANT")) return;

  const lastError = { code: result, message: messages[result] };
  const canRetry = claim.attemptCount < maxAttempts && claim.recoveryCount < maxRecoveries;
  if (canRetry && result === "MISSING_GRANT" && claim.recovering) {
    return release(claim, { status: "PENDING", nextAttemptAt: new Date(), lastError });
  }
  if (canRetry && result === "TEMPORARY_ERROR") {
    const delay = claim.attemptCount === 1 ? 5000 : 10000;
    return release(claim, {
      status: "RETRYING", nextAttemptAt: new Date(Date.now() + delay), lastError,
    });
  }
  return release(claim, { status: "FAILED", lastError });
}

export type FailureCheck = (orderId: string, attemptCount: number) => Promise<boolean>;

// Process at most one claim. Database errors leave the lease available for recovery.
export async function processOne(shouldFail?: FailureCheck) {
  const claim = await claimOne();
  if (!claim) return false;
  if (!(await ownsLease(claim))) return true;
  if (claim.recovering) {
    let permanent;
    try {
      await recordStart(claim);
      const interrupted = await recordFinish(claim, "INTERRUPTED", "LEASE_EXPIRED");
      if (!interrupted) permanent = await recordedFailure(claim);
    } catch (error) {
      if (claim.recoveryCount < maxRecoveries) throw error;
      // Broken history must not block the final ledger check forever.
      logger.error("Attempt history unavailable during final recovery");
    }
    const result = await fulfil(claim);
    if (result !== "LEASE_LOST") {
      await settle(claim, result === "SUCCEEDED" ? result : permanent ?? result);
    }
    return true;
  }

  await recordStart(claim);
  const check = shouldFail ? () => shouldFail(claim.orderId, claim.attemptCount) : undefined;
  let result = await fulfil(claim, () => ownsLease(claim), check);
  if (result === "TEMPORARY_ERROR" && claim.attemptCount === maxAttempts) {
    // A timed-out insert may have succeeded. Never insert a fourth time.
    result = await fulfil(claim);
  }
  if (result === "LEASE_LOST" || !(await ownsLease(claim))) return true;

  const finished = result === "SUCCEEDED"
    ? await recordFinish(claim, "SUCCEEDED")
    : await recordFinish(claim, "FAILED", result);
  if (finished) await settle(claim, result);
  return true;
}

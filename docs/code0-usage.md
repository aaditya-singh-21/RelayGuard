# Code0 usage and independent checks

Aaditya used the Code0 VS Code extension for backend work. These five examples summarize the local task briefs and the resulting code. The prompts below are condensed. Commit IDs identify the checkpoints containing the work, including corrections made before committing. Private extension files and credentials are excluded.

## 1. Database models · 84b6d9a

**Brief.** Define the four Mongoose models, validate their fields and register their indexes before startup. Keep development data untouched.

**Code0 work.** Implemented the [models](../server/src/models) for orders, webhook events, attempts and grants. The attempt key includes the event, cycle and attempt number so a replay can start at attempt one.

**Independent check.** Reviewed the index options as well as the field names. The [attempt tests](../server/tests/processing-attempt.test.ts) check the compound constraint. The later [database tests](../server/tests/integration/payments.integration.ts) exercise duplicate deliveries with live indexes. An order and a payment each have an independent uniqueness constraint on grants.

## 2. Signed webhook ingestion · 900a777

**Brief.** Receive signed payment captures, reject invalid payloads and handle redelivery without resetting worker state.

**Code0 work.** Implemented [raw-body verification and persistence](../server/src/webhooks). Review led to stricter capture checks, rejection of unacknowledged writes and a keyed reference for conflict logs.

**Independent check.** Inspected middleware order and ran the [receiver tests](../server/tests/razorpay.test.ts). Identical deliveries receive 200, a conflicting event receives 409 and uncertain persistence receives 503. This keeps an unconfirmed write from appearing successful.

## 3. Bug Hunter · worker recovery · b388ac2

**Brief.** Reproduce uncertainty on the final grant, a delayed grant arriving during recovery and a permanent failure losing its original cause.

**Code0 work.** Added bounded read-only reconciliation and preserved recorded permanent outcomes. The worker can recognize a matching grant after a crash without issuing another one.

**Independent check.** Reviewed [recovery regressions](../server/tests/recovery.test.ts) and ran [restart and competing-worker tests](../server/tests/integration/recovery.integration.ts). Recovery after the grant write completes with one grant. An expired claim cannot overwrite a newer claim.

## 4. Bug Hunter · operator sessions · d4619ba

**Brief.** Reproduce failed session storage and insecure production login, then correct the failure paths.

**Code0 work.** Updated [session handling](../server/src/auth/session.ts) and [login](../server/src/auth/routes.ts) to require confirmed persistence before success and HTTPS in production.

**Independent check.** Ran the [auth tests](../server/tests/auth.test.ts) with controlled store failures. Failed persistence cannot silently create a valid login. Failed logout reports uncertainty. Production HTTP is rejected before session access.

## 5. Management APIs and manual replay · f4d9079

**Brief.** Implement protected operational queries and allow a failed event to start a new cycle only if the operator is still viewing the current cycle.

**Code0 work.** Implemented six reads and [atomic replay](../server/src/management/replay.ts). A conditional update checks event ID, failed status and expected cycle together.

**Independent check.** The [replay integration test](../server/tests/integration/replay.integration.ts) sends ten simultaneous requests. One receives 202 and nine receive 409. The first cycle's history remains visible. Ten subsequent deliveries leave one grant and 100 credits.

## Attribution and evidence

Direct Codex sessions completed the integration suite (6848fb8), React console, frontend regression fixes (ca952c0) and final review after Code0 credits ran out. The proposed Code0 Test Writer and final reviewer handoffs are excluded from the completed activities. See [verification results](testing.md) for the independently rerun checks and their limits.

# How RelayGuard recovers a purchase

A customer pays ₹499 for 100 credits. The gateway receives HTTP 200, then the merchant's server crashes. When the customer asks where the credits went, the operator needs two pieces of evidence. The webhook event shows what the gateway reported. A matching credit grant shows what the customer received.

## Startup and readiness

The API and background worker share one MongoDB connection.

1. [Server startup](../server/src/server.ts) loads the environment. [Configuration validation](../server/src/config/env.ts) selects a database URI and rejects an invalid port or unsafe test database name.
2. [Database setup](../server/src/config/database.ts) connects to MongoDB and awaits `init()` on every registered model. Startup stops if initialization fails.
3. [Express](../server/src/app.ts) starts serving requests. The [React console](../client/src/App.tsx) checks `GET /api/health` every ten seconds through the development proxy. Live management views refresh about every two seconds.

| Observation                              | What it tells the operator                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| No HTTP response                         | Check startup logs and the API port. An initial database failure prevents listening.       |
| HTTP 200 with `{"status":"ok"}`          | Mongoose reports a connected state. This check does not run a payment or query the ledger. |
| HTTP 503 with `{"status":"unavailable"}` | The API is running and Mongoose reports that the connection is unavailable.                |

## Operator access

Startup validates the operator settings and waits for the session TTL index on the
existing MongoDB client before listening. The [session layer](../server/src/auth/session.ts)
loads a signed, host-only cookie only for auth, management and enabled simulator routes.
Health and the raw webhook receiver never require a session. Simulator deliveries still
authenticate with the webhook signature alone. Management uses the same operator
guard as the simulator and remains available when demo mode is disabled.

Login accepts JSON, applies a process-local IP limit and runs bcrypt even for an unknown
email. On success the server regenerates the session ID, generates a random CSRF token
and saves the session before replying. The browser receives an HttpOnly SameSite=Lax
cookie. Production adds Secure and trusts only loopback proxy hops. The proxy must
overwrite forwarded client and protocol headers and enforce HTTPS.
Production rejects HTTP with 403 before loading a session on every route using
the session layer. Development permits local HTTP.

The guard checks the current operator email and absolute deadline on each request.
Authenticated writes require the session token in X-CSRF-Token. Keep the browser
client same-origin. Logout destroys the record and expires the cookie. Session lookup
failure denies access. On storage failure the session layer detaches request state
to prevent an automatic save or cookie and returns 503 if headers are still pending.
Failed logout cannot guarantee revocation. Late save or touch failures produce a
generic warning without sending a second response. See [API contracts](api.md).

## Management queries and replay

The [management router](../server/src/management/routes.ts) validates each request
after authentication and readiness checks. [Reads](../server/src/management/reads.ts)
project public fields. Event detail uses the unique eventId and orderId indexes,
then checks both orderId and paymentId on the grant. Each grant identifier has
its own unique index. The nonunique userId index supports per-user grant lookups.
The unique (eventId, cycle, attemptNumber) index supports ordered history.

Dashboard counts apply the same half-open time range independently to event and
grant creation. Balances aggregate all grants for one user. Page data and counts
use matching filters in separate queries, so concurrent writes can change totals
between reads. Existing status and schedule indexes serve worker claims. Date
sorting and literal substring searches may require scans or in-memory sorting.
Phase 7 adds no indexes. Check query plans and concurrent writes on isolated
MongoDB in Phase 8.

[Replay](../server/src/management/replay.ts) atomically changes a matching FAILED
cycle to PENDING and makes it immediately due. The worker claims the new cycle
through ordinary polling, rechecks the order and reconciles existing grants.
Attempts from earlier cycles remain visible. See ADR-013 in [decisions](decision.md#adr-013--replay-only-the-observed-failed-cycle).

## Purchase flow

Phase 5 adds a demo-only sender to the Phase 3 receiver and Phase 4 worker.
Startup loads the simulator model before index initialization only when enabled.
The router sits after JSON parsing, separate from the raw webhook route.
It signs the exact bytes sent with HMAC-SHA256 and supplies the event ID separately.
Requests target only the configured port on 127.0.0.1 at `/api/webhooks/razorpay`,
with a five-second deadline and no redirects. Responses expose IDs and safe outcomes.

```mermaid
sequenceDiagram
    participant S as Server simulator
    participant R as Webhook receiver
    participant D as MongoDB
    participant W as Worker
    S->>D: Create order for 49,900 paise and 100 credits
    S->>D: Save original delivery and failure mode
    S->>R: Send signed payment.captured
    R->>R: Verify original bytes and validate payment fields
    R->>D: Insert PENDING event
    D-->>R: Confirm write
    R-->>S: HTTP 200
    W->>D: Claim due event and record attempt
    W->>D: Read order and compare amount and currency
    W->>D: Insert or verify matching grant
    W->>D: Record outcome and complete owned event
```

The receiver acknowledges a matching redelivery without resetting processing state. A reused event ID with conflicting details returns 409. If the write outcome is uncertain, the receiver returns 503 so the sender can retry safely.

## Worker lifecycle

In demo mode, after validation and grant reconciliation, a new grant candidate triggers
one purchase lookup by order ID. TEMPORARY fails only durable attempt one of an event.
PERSISTENT fails every eligible attempt. Both use TEMPORARY_ERROR. NORMAL or a missing
record allows the usual lease check and insert. A lookup error follows the existing
transient error path. Recovery and existing grants bypass injection. A mode change
affects the next lookup and cannot interrupt an insert already underway.

[Polling](../server/src/worker/poll.ts) starts after database initialization and the HTTP listening event. One poll handles at most one event. After work the next poll runs on the next timer turn. An empty queue, disconnected database or poll exception delays the next check by two seconds. On SIGINT or SIGTERM the server cancels future polls and stops accepting requests. It waits for the current poll and HTTP requests before disconnecting MongoDB.

[The queue](../server/src/worker/queue.ts) first tries to reclaim the oldest expired lease. Otherwise it atomically claims the earliest due `PENDING` or `RETRYING` event, increments its attempt count and removes the schedule. Each claim sets a fresh token and a 30-second deadline. Event updates require the same event, cycle, attempt, token, `PROCESSING` state and an unexpired deadline.

The receiver has already checked capture status. [Fulfilment](../server/src/worker/fulfilment.ts) verifies the amount in paise and currency against the order and takes the recipient and quantity from that order. A missing order, mismatched terms or conflicting grant fails immediately. A temporary failure schedules a retry in MongoDB after five seconds, then ten seconds. On an uncertain third attempt the worker checks the ledger again without inserting. There is no fourth attempt.

## Crash after a grant

Suppose the worker writes a grant for `order_456` and crashes before updating the event. The ledger already contains 100 credits. The event still says `PROCESSING`.

1. After the claim expires, recovery takes ownership with a new token. The old token can no longer finalize the event.
2. Recovery checks the grant against the order, payment, user and credit quantity, even on the last permitted attempt.
3. A match lets recovery complete the event with the original grant. A conflict goes to investigation. The customer keeps exactly 100 credits in the matching case.

Recovery restores missing history and marks unfinished work `INTERRUPTED`. If the attempt already finished, recovery reads its outcome by event, cycle and attempt number. A stored permanent failure such as `UNKNOWN_ORDER` survives later order creation unless a matching grant proves fulfilment. While both budgets remain, interrupted work with no visible grant can return to `PENDING`.

After the third attempt, a missing grant or unavailable ledger leaves the event in `PROCESSING` until its lease expires. Each reclaim uses a fresh 30-second lease and checks the ledger without inserting credits. Recovery stops deferring at `recoveryCount = 3`, including any recoveries already used earlier in the cycle. A matching grant completes the event. Otherwise a successful empty read yields `MISSING_GRANT` and an inconclusive read yields `TEMPORARY_ERROR`. If history remains unavailable at the limit, the worker logs the gap and relies on the order and ledger.

If the final update fails or its owner crashes, the next owner can repeat settlement at the capped count. A grant that lands after the last check can still require manual investigation. See ADR-010 in the [decision log](decision.md).

The unit tests use mocked database operations and timers. Live index enforcement, concurrent database writes and process crashes require separate MongoDB verification. Manual replay is outside Phase 4.

See the [data model](data-model.md) for the fields involved and the [decision log](decision.md) for the trade-offs.

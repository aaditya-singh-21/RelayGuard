# Data model and integrity checks

The Phase 2 schemas live in `server/src/models/`. They use gateway IDs to connect records. A webhook can refer to an unknown order, so the worker must check that the order exists before granting credits.

## Follow one purchase

The following sample rows illustrate a recovery scenario.

| Collection            | Example                                                 | Question answered                                       |
| --------------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| `orders`              | `order_456`, `user_001`, 49,900 paise, INR, 100 credits | What did the customer buy?                              |
| `webhook_events`      | `evt_A`, `pay_123`, `order_456`, `PROCESSING`           | What did the provider report, and who is processing it? |
| `processing_attempts` | `evt_A`, cycle 1, attempt 2, `STARTED`                  | Which attempt was in progress?                          |
| `credit_grants`       | `order_456`, `pay_123`, `user_001`, 100 credits         | What did the customer receive?                          |

The event and attempt can still be in progress when a grant exists. See [crash recovery](architecture.md#crash-after-a-grant).

## Schema rules

- **Orders** store immutable purchase terms. Amounts use integer paise and currency is restricted to INR. The schema allows positive safe integers for price and quantity. The simulator selects the ₹499 pack.
- **Webhook events** preserve incoming identifiers, amount and currency. A three-letter uppercase currency such as USD passes schema validation so a mismatch with an INR order can be investigated. A new event defaults to `PENDING`, cycle 1, zero attempts and zero recoveries. It is immediately eligible through `nextAttemptAt`.
- **Claims and errors** belong to the event. `lockToken` identifies the claim, `lockedUntil` sets its expiry and `lastError` holds a code and message. These optional fields may be absent. Consumers should handle missing values.
- **Grants** store immutable order, payment, user and credit fields. An existing grant must match all four before a later worker can report success.
- **Attempts** start as `STARTED` with a start time. The other outcomes are `SUCCEEDED`, `FAILED` and `INTERRUPTED`. The worker sets `finishedAt` and records an `errorCode` where applicable.

## Demo purchases

Only demo startup registers [simulator_purchases](../server/src/simulator/purchase.ts).
Separate unique indexes protect the original UUID-based orderId, paymentId and eventId.
Those IDs, amountPaise (49900) and currency (INR) are immutable. Only failureMode
can be edited through the API. The order holds the user and credits. Scenario variants
are built in memory and never replace the stored original. No secret or signature is saved.
The order is written first. A second write failure can leave an undelivered order.
Neither write failure triggers HTTP. A later transport failure leaves both records available.

## Declared indexes

Each row represents one index, excluding MongoDB's default `_id` index. All listed keys are ascending.

| Collection            | Keys in order                   | Unique | Purpose                                                                         |
| --------------------- | ------------------------------- | ------ | ------------------------------------------------------------------------------- |
| `orders`              | `orderId`                       | Yes    | Look up one purchase by gateway order.                                          |
| `webhook_events`      | `eventId`                       | Yes    | Deduplicate repeated delivery.                                                  |
| `webhook_events`      | `status, nextAttemptAt`         | No     | Find due work.                                                                  |
| `webhook_events`      | `status, lockedUntil`           | No     | Find expired claims.                                                            |
| `credit_grants`       | `orderId`                       | Yes    | Prevent two grants for one order.                                               |
| `credit_grants`       | `paymentId`                     | Yes    | Prevent reuse of a payment across orders.                                       |
| `credit_grants`       | `userId`                        | No     | Find grants for a user's balance.                                               |
| `processing_attempts` | `eventId, cycle, attemptNumber` | Yes    | Keep one row per attempt. See ADR-009 in the [decision log](decision.md). |

## Operator sessions

The single operator comes from server configuration. No users collection is required.
connect-mongo stores a session ID as `_id`, a serialized session (cookie metadata,
operator email, CSRF token and absolute expiry in milliseconds), and an `expires`
date in `operator_sessions`. Treat these records as sensitive. The password, bcrypt
hash and cookie signing secret stay out of MongoDB. Startup creates a single-field
TTL index on `expires` with expireAfterSeconds 0. Cleanup can lag behind the 30-minute
deadline enforced by the guard. Logout deletes the session without touching payments.

## Database verification

The foundation tests use controlled readiness. To check actual index creation, start the API in test mode with an isolated `MONGODB_TEST_URI` ending in a database name suffixed with `_test`. In PowerShell, run `$env:NODE_ENV = "test"` followed by `npm run dev -w server` in a fresh terminal. Close that terminal after the check.

Connect a MongoDB shell to the same test database. Confirm the database name first, then inspect the key order and unique flags against the table above. These commands only read metadata.

```javascript
db.getName();
db.orders.getIndexes();
db.webhook_events.getIndexes();
db.credit_grants.getIndexes();
db.processing_attempts.getIndexes();
```

The following write checks require isolated fixtures. They are expected outcomes to verify against MongoDB.

| Try inserting                                     | Expected result                                        |
| ------------------------------------------------- | ------------------------------------------------------ |
| Same order ID twice, or same event ID twice       | Second insert fails with duplicate key error `E11000`. |
| Two event IDs for the same payment and order      | Both event records are allowed.                        |
| Same order with a different payment in the ledger | Second grant fails on `orderId`.                       |
| Same payment with a different order in the ledger | Second grant fails on `paymentId`.                     |
| Same attempt twice for one event and cycle        | Second insert fails on the compound unique index.     |
| Attempt 1 in cycle 1 and attempt 1 in cycle 2     | Both records remain available for the timeline.        |

An index declaration alone cannot establish that a live database enforces it. Record the database checks separately from TypeScript and smoke test results.

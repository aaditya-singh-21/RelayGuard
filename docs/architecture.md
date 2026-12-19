# How RelayGuard recovers a purchase

A customer pays ₹499 for 100 credits. The gateway receives HTTP 200, then the merchant's server crashes. When the customer asks where the credits went, the operator needs two pieces of evidence. The webhook event shows what the gateway reported. A matching credit grant shows what the customer received.

## Startup and readiness

The current application exposes a status page and a health endpoint. The four Mongoose models define how payment records will be stored.

1. [Server startup](../server/src/server.ts) loads the environment. [Configuration validation](../server/src/config/env.ts) selects a database URI and rejects an invalid port or unsafe test database name.
2. [Database setup](../server/src/config/database.ts) connects to MongoDB and awaits `init()` on every registered model. Startup stops if initialization fails.
3. [Express](../server/src/app.ts) starts serving requests. The [React status page](../client/src/App.tsx) polls `GET /api/health` every two seconds through the development proxy.

| Observation                              | What it tells the operator                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| No HTTP response                         | Check startup logs and the API port. An initial database failure prevents listening.       |
| HTTP 200 with `{"status":"ok"}`          | Mongoose reports a connected state. This check does not run a payment or query the ledger. |
| HTTP 503 with `{"status":"unavailable"}` | The API is running and Mongoose reports that the connection is unavailable.                |

## Planned purchase flow

The diagram shows the target behaviour from Phase 3 onward. The current webhook route only preserves raw bytes for future signature verification.

```mermaid
sequenceDiagram
    participant S as Server simulator
    participant R as Webhook receiver
    participant D as MongoDB
    participant W as Worker
    S->>D: Create order for 49,900 paise and 100 credits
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

The receiver will acknowledge an identical redelivery after matching the stored payment details. A reused event ID with conflicting details requires investigation. If the write outcome is uncertain, the receiver will return 503 so the sender can retry safely.

## Crash after a grant

Suppose the worker writes a grant for `order_456` and crashes before updating the event. The ledger already contains 100 credits. The event still says `PROCESSING`.

1. After the claim expires, recovery takes ownership with a new token. The old token can no longer finalize the event.
2. Recovery checks the grant against the order, payment, user and credit quantity, even on the last permitted attempt.
3. A match lets recovery complete the event with the original grant. A conflict goes to investigation. The customer keeps exactly 100 credits in the matching case.

For temporary failures without a grant, the planned retry delays are five seconds and ten seconds. After three failed attempts the event moves to `FAILED`. An operator can replay a failed event after fixing the cause. Replay starts a new cycle and preserves earlier attempts.

See the [data model](data-model.md) for the fields involved and the [decision log](decision.md) for the trade-offs.

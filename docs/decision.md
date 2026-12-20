# Architectural decision log

RelayGuard must be able to process a purchase again after a crash without granting credits twice. These records explain the choices behind that requirement.

**Accepted** records describe agreed design choices. The phase label shows how far implementation has progressed. **Open** records describe questions still under review. When a decision changes, add a dated entry, link back to the old one and mark the old entry superseded. Keep the original reasoning available.

## ADR-001 · Keep the client and server in one repository

**Accepted · Phase 1 · 2026-12-19**

The React app runs in a browser and the Express API runs on Node.js. Each needs its own dependencies and build commands. A change to the health response can affect both applications.

We use two npm workspaces with one lockfile. A reviewer can install the project once and run both applications from the root. A change to an API and its caller can be reviewed in one commit. The shared lockfile also means dependency updates can affect both builds, so we typecheck both workspaces together.

## ADR-002 · Wait for MongoDB before accepting traffic

**Accepted · Phases 1–2 · 2026-12-19**

The receiver will depend on MongoDB to save a notification and enforce uniqueness. Listening while indexes are still being built would allow requests to arrive before those safeguards are ready.

Startup connects to MongoDB and awaits initialization of the registered models. A failure prevents the HTTP listener from opening. The trade-off is that even the health endpoint is unreachable during an initial database outage. After startup, a lost connection can produce a 503. See the [startup sequence](architecture.md#startup-and-readiness).

## ADR-003 · Give deliveries and purchases separate identities

**Accepted · Phase 2 indexes defined · 2026-12-19**

The provider can redeliver one event or send two different events about the same purchase. Keeping only one event per order would discard evidence. Deduplicating solely by event ID would allow both events to grant credits.

We store each distinct event once. The ledger has separate unique indexes on order ID and payment ID. A unique pair would still allow the same order with a different payment. The two constraints fit the current assumption of one captured payment per order. Revisit them before supporting split payments.

## ADR-004 · Derive purchased credits from grants

**Accepted · Grant schema defined, balance query planned · 2026-12-19**

Updating a balance after inserting a grant creates a second point of failure. A crash between the writes could leave the customer with a recorded purchase and a stale balance.

We will sum the user's grants. Recovery can check the existing grant before completing an event. Reads require aggregation, which is acceptable for the demo. Credit spending and refunds would require additional ledger entries and a revised balance calculation.

## ADR-005 · Use the stored event as the work queue

**Accepted · Phase 4 · 2026-12-19**

A separate enqueue operation could fail after the webhook was saved. We insert the event as `PENDING` and let a worker in the API process claim it from MongoDB. An expiring claim lets a new worker resume after a crash.

Polling adds latency and database reads. The API and worker also restart together. Reconsider a separate worker process if processing starts delaying HTTP requests. The [recovery walkthrough](architecture.md#crash-after-a-grant) shows why reprocessing must be safe.

## ADR-006 · Should an attempt number be unique within a cycle?

**Superseded by ADR-009 · Phase 4 · 2026-12-19**

The original proposal for an index on `(eventId, cycle, attemptNumber)` orders history and permits duplicate triples. The proposed alternative is a unique index so two writers cannot create the same attempt twice.

Before implementing recovery, decide how to resume a `STARTED` attempt after a crash. If one row represents one attempt, a repeated insert should reconcile the existing row. Verify this with a concurrent insert and a replay that legitimately starts attempt 1 in a new cycle.

## ADR-007 · Authenticate the original delivery before parsing

**Accepted · Phase 3 · 2026-12-19**

The route reads uncompressed JSON bytes before the shared parser. We verify the [Razorpay signature](https://razorpay.com/docs/webhooks/validate-test/) with HMAC-SHA256 and a timing-safe comparison of fixed-length digests. Missing or invalid signatures return 401. Startup requires a nonblank server-side `RAZORPAY_WEBHOOK_SECRET`. Only one secret is active, so rotation can invalidate older deliveries.

The signature covers the body alone. We validate the event ID header separately. For this integration, event, payment and order IDs accept 1–128 ASCII letters, digits, underscores or hyphens. Zod requires a `payment.captured` event with positive safe-integer paise and a three-letter uppercase currency. The payment entity must have `status: "captured"`. The optional `captured` flag must be true when supplied. Invalid JSON or fields return 400. Only the identifiers, amount and currency enter storage.

Conflict logs include a 96-bit prefix of HMAC-SHA256 over `event:` and the event ID using the webhook secret. This allows correlation without logging raw IDs, payloads or signatures. The reference changes when the secret rotates.

## ADR-008 · Reconcile redeliveries after the insert

**Accepted · Phase 3 · 2026-12-19**

Both database URIs reject `w=0`. We preserve stronger write concerns and use a single-document Mongoose `insertMany` with `rawResult` to retain validation and defaults while checking the driver response. A new `PENDING` event earns HTTP 200 only when the driver acknowledges exactly one insert.

The unique event ID index decides which concurrent insert succeeds. On duplicate key we read that ID and compare payment ID, order ID, amount and currency. A match returns 200 regardless of processing state. A mismatch returns 409. Neither path modifies the original record.

A disconnected database, failed write, failed lookup or missing duplicate record returns 503. Redelivery can resolve an uncertain write. As described in ADR-003, a different event ID can still refer to the same purchase.

## ADR-009 · Preserve one row per attempt and reconcile expired claims

**Accepted · Phase 4 · 2026-12-19**

This resolves ADR-006. The existing unique index on `(eventId, cycle, attemptNumber)` lets the worker upsert the start once and close only a `STARTED` row. Recovery can fill a gap after a claim without overwriting an earlier outcome.

The event and ledger remain authoritative because the attempt, grant and event are separate writes. A worker checks its lease before inserting a grant and includes the token and deadline in event updates. The lease can expire between the check and the insert. Separate unique order and payment indexes arbitrate concurrent inserts. After a duplicate key the worker compares order, payment, user and credits before accepting the grant.

We limit each cycle to three attempts and stop requeueing at the third recovery. A matched grant completes the event even when its attempt was interrupted. ADR-010 refines how the last attempt settles.

## ADR-010 · Separate fulfilment attempts from final ledger checks

**Accepted · Phase 4 · 2026-12-20**

An insert can outlive its lease, and a lost acknowledgement can coincide with an unavailable ledger. After the third attempt, use remaining lease expiries for read-only checks. An empty read confirms absence only at that instant. An unavailable read leaves the outcome unknown. Preserve the distinction in the final error and keep any recorded permanent failure unless the grant matches.

The recovery counter saturates at three in the atomic claim. Excluding exhausted leases entirely would strand an event if the final owner crashed. At the cap each owner must try to settle immediately and cannot defer or issue credits. Repeated crashes or failed settlement writes can still cause repeated reclamation until a write succeeds. A terminal event is never automatically reopened, so an arbitrarily late grant can leave its status stale.

## ADR-011 · Exercise receipt and recovery through the existing boundaries

**Accepted · Phase 5 · 2026-12-20**

Send signed loopback HTTP so demonstrations exercise raw bytes, authentication,
validation and duplicate handling. Persist the original before delivery to support
restart and uncertain responses. Separate writes keep local MongoDB setup simple
at the cost of a possible orphan order. The simulator never writes events or grants.

Use the worker's durable attempt count and one optional check before the final lease
check. This preserves retry budgets and read-only settlement across restarts. Keep
unauthenticated controls off by default and restrict demo listening to loopback.
Use an isolated database and disable demo mode on restart to roll back without deleting history.

## ADR-012 · Keep operator sessions in the application database

**Accepted · Phase 6**

One configured email and bcrypt hash cover the operator workflow. express-session
handles signed IDs, rotation and logout. connect-mongo reuses the selected database
and client so sessions survive application restarts without another service. A fixed
30-minute deadline bounds access even if cleanup runs late. Rotate the signing key
to revoke all cookies, including after a credential change.

This supersedes ADR-011's unauthenticated demo controls. Require a session and a
session-bound CSRF header for simulator writes and management writes. Leave
gateway signatures independent. express-rate-limit counts failed logins by IP in
one process. Restarts reset the count and replicas would need a shared limiter.
To roll back, disable demo mode first, rotate the key and keep the API private.

## ADR-013 · Replay only the observed failed cycle

**Accepted · Phase 7**

An operator may act on an old page or repeat a request after a timeout. Matching
FAILED alone could reopen a later failure. Require the observed cycle and event ID
in the same conditional update. Increment the cycle, reset both counters, remove
the error and lease, and schedule PENDING immediately. A missed update triggers
only an existence check to distinguish 404 from 409.

Only the worker fulfils purchases. Retaining the payment facts, attempt history
and ledger lets existing grant uniqueness and reconciliation protect against
duplicate credits. Disabling the management routes stops new replay requests.
Previously accepted jobs remain eligible for processing.

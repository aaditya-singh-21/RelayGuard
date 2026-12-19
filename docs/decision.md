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

**Accepted · Queue fields defined, worker planned · 2026-12-19**

A separate enqueue operation could fail after the webhook was saved. We will insert the event as `PENDING` and let a worker in the API process claim it from MongoDB. An expiring claim lets a new worker resume after a crash.

Polling adds latency and database reads. The API and worker also restart together. Reconsider a separate worker process if processing starts delaying HTTP requests. The [recovery walkthrough](architecture.md#crash-after-a-grant) shows why reprocessing must be safe.

## ADR-006 · Should an attempt number be unique within a cycle?

**Open · Phase 2 · 2026-12-19**

The current index on `(eventId, cycle, attemptNumber)` orders history and permits duplicate triples. The proposed alternative is a unique index so two writers cannot create the same attempt twice.

Before implementing recovery, decide how to resume a `STARTED` attempt after a crash. If one row represents one attempt, a repeated insert should reconcile the existing row. Verify this with a concurrent insert and a replay that legitimately starts attempt 1 in a new cycle.

# Testing payment recovery

The central check is a ₹499 purchase that initially grants zero credits. After the operator restores processing, ten simultaneous replay requests must start exactly one new cycle. Ten more deliveries of the same payment must leave exactly one 100-credit grant.

## Phase 8 verification · 20 December 2026

The Atlas run passed all 34 checks across four integration files in 57.64 seconds, with zero failures or skips. This includes seven configuration guard checks that run without a database connection. An independent collection listing after teardown found zero remaining integration namespaces. The 117 fast tests, lint, strict TypeScript checks and both production builds also passed.

## Run locally

Use Node 22.12 or newer in the 22.x line. Run `npm ci` from the repository root. Set both database URIs in the ignored `server/.env`. Local examples follow.

```dotenv
MONGODB_URI=mongodb://127.0.0.1:27017/relayguard_demo
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/relayguard_test
```

For Atlas, use an explicit database name in each URI and a test user restricted to the test database. The test account needs permission to list collections, create and remove temporary collections, create indexes, and read and write fixtures. The suite generates its own operator credentials and signing secrets. No running API, browser or payment account is required.

| Command from the repository root | Coverage |
| --- | --- |
| `npm test` | Fast unit and HTTP tests, including controlled time and simulated storage failures. |
| `npm run test:integration` | Real MongoDB, signed HTTP delivery, Express routes, worker and restart tests. |
| `npm run test:integration -w server -- replay` | Focused retry and operator recovery walkthrough. |
| `npm run test:integration -w server -- recovery` | Process exits, competing claims and ledger conflicts. |

## How to read the results

| Suite | What must hold |
| --- | --- |
| [Safety](../server/tests/integration/safety.integration.ts) | Invalid configuration stops before connection. MongoDB exposes the expected index definitions. A pending record outside the worker's queue survives claims and cleanup. |
| [Payments](../server/tests/integration/payments.integration.ts) | Signed deliveries cross a real loopback HTTP connection. Invalid messages produce no processable event. Mismatches fail once. Distinct event IDs for the same purchase produce one grant. Session reuse, logout, CSRF, search, metrics and balances use persisted records. |
| [Replay](../server/tests/integration/replay.integration.ts) | A temporary failure succeeds on retry. Persistent failure exhausts three attempts and the remaining recovery checks. One replay returns 202 and nine return 409. Cycle 1 history survives cycle 2 and the ledger still contains 100 credits after redelivery. |
| [Recovery](../server/tests/integration/recovery.integration.ts) | A disconnected receiver returns 503. One worker wins a contested claim. A stale token cannot complete or reschedule the event. MongoDB rejects conflicting grant inserts. A final ledger check cannot create a fourth fulfilment attempt. |

## Isolation and cleanup

The dedicated Vitest configuration runs files serially in isolated Node processes with `NODE_ENV=test`. The harness validates both URIs and connects only to the explicit test target. It checks the driver's database name and requires the literal `_test` suffix. Each suite uses a fresh UUID prefix for all five Mongoose collections and its MongoDB session collection. This matters because the worker can claim any eligible event in its collection.

Before initializing indexes, the harness checks model names and refuses collisions. After each test it deletes fixture records by ID and verifies zero remaining rows. Teardown removes only that suite's empty temporary collections, closes the listener and disconnects MongoDB. An externally interrupted test runner can leave collections behind. Confirm ownership before removing any leftovers. Never clear the whole database.

## What is simulated

- [Restart checkpoints](../server/tests/integration/restart-child.ts) deliberately exit a Node process after HTTP acknowledgement, after a claim or after inserting a grant. A fresh process reconnects and runs the worker against the same records. The database stays online.
- Other crash windows are reconstructed by stopping between real database operations, including after recording an attempt outcome and during final reconciliation.
- The suite checks persisted five- and ten-second retry schedules and early ineligibility, then moves only test timestamps into the past. It also expires leases this way. The worker runs one claim at a time under test control. These checks do not measure wall-clock polling latency.
- Authenticated requests use temporary credentials and a MongoDB session store with a private collection. Session persistence is checked across Express instances. The suite does not exercise a browser or deployed TLS proxy.

## Troubleshooting

If initialization fails, check the database names, test user permissions, Atlas network access and environment overrides in the terminal. The suite fails when the database is unavailable. It does not silently switch to a mock. For restart failures, run the recovery file alone and check that Node can launch child processes and connect to the test database.

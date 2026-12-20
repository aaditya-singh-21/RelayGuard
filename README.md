# RelayGuard

What happens if a customer pays ₹499 for 100 credits, the gateway receives HTTP 200, and the application crashes before issuing the credits?

RelayGuard stores the signed payment notification before acknowledging it. A background worker grants credits, retries temporary failures and checks the ledger after a crash. An operator can investigate a failed payment and replay it without losing the original attempt history.

![Recovery demo showing a failed purchase, one accepted replay, and 100 credits after ten redeliveries](docs/recovery-demo.svg)

*Animated walkthrough of the [tested recovery scenario](server/tests/integration/replay.integration.ts). The gateway is simulated. The HTTP receiver, worker and MongoDB ledger run locally or against Atlas.*

## Try the recovery demo

After [setup](#run-locally), sign in with the operator credentials you configured. Use a private demo database and set `DEMO_MODE=true` before starting.

1. In **Payment sandbox**, create one **normal** delivery with **Persistent** failure mode. Save the order ID. The receiver returns 200 but the balance stays unchanged.
2. Open **Inspect event**. Three attempts and the final recovery checks take about 105 seconds plus polling time. Wait for **Failed**.
3. Choose **Open order in sandbox → Restore normal processing**. Return to the failed event, select **Replay event** and confirm. HTTP 202 queues cycle 2. Watch it complete and check both cycles in the timeline.
4. Check the order in **Credit ledger** for one 100-credit grant. In the sandbox, select that same order and **Resend 10 concurrently**. All ten responses should be 200 and the balance should stay unchanged.

The [console guide](client/README.md) covers filters, session behaviour and interpreting the balance. The [Postman walkthrough](#authenticated-postman-walkthrough) covers direct API checks.

## How it works

| Component | Responsibility |
| --- | --- |
| React, Vite, TypeScript and TanStack Query | Display live event status, attempt history, balances and replay controls. |
| Node.js and Express | Verify Razorpay-style signatures over raw bytes, store captured events and protect operator actions with sessions and CSRF tokens. |
| In-process worker | Claim due events with a 30-second lease, validate order terms, retry after 5 and 10 seconds and reconcile existing grants. |
| MongoDB and Mongoose | Deduplicate event IDs. Separate unique indexes on order and payment prevent a second grant even across different event IDs. |

**Scope and limitations.** This is a single-operator recovery console with a local payment simulator. It moves no real funds. The balance sums purchased credits for a user across orders. Spending, refunds and customer accounts are outside scope. The worker runs with the API, so processing pauses while the service is offline. Demo failure injection is disabled by default.

## Code0 usage

The Code0 VS Code extension was used to build the Mongoose models, webhook receiver and management APIs, and to debug worker recovery and operator sessions. The [Code0 usage notes](docs/code0-usage.md) cover all five tasks, the fixes made during review and the tests used to verify them. Codex was used separately for integration testing, the React console and the final review.

## Documentation

| Guide                                | Question it answers                                                         |
| ------------------------------------ | --------------------------------------------------------------------------- |
| [API](docs/api.md) | How do I authenticate, filter events and replay a failure? |
| [Testing](docs/testing.md) | How do I verify concurrent replay, process restarts and the single-grant guarantee? |
| [Architecture](docs/architecture.md) | What runs today, and how will a ₹499 purchase survive a crash?              |
| [Decision log](docs/decision.md)     | Why did we choose this design, and what would make us reconsider it?        |
| [Data model](docs/data-model.md)     | Which fields identify a purchase, and which duplicates does MongoDB reject? |

## Run locally

Use Node.js 22.12 or newer in the 22.x line, npm and a running MongoDB instance or an accessible Atlas cluster. From the repository root in PowerShell, run the following on first setup.

```powershell
npm ci
if (!(Test-Path server/.env)) { Copy-Item server/.env.example server/.env }
```

Edit `server/.env` before starting. The example targets local MongoDB. For Atlas use a URI such as `mongodb+srv://USER:PASSWORD@HOST/relayguard?retryWrites=true` and supply a separate URI for tests. Encode special characters in credentials. Keep credentials out of Git and client variables.

| Variable           | Meaning                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI`      | Required normal connection. The database name cannot end in `_test`.                                        |
| `RAZORPAY_WEBHOOK_SECRET` | Required server-only signing secret. For the payment simulator, generate a random secret locally and use the same value for signing and verification. No real Razorpay account is required. |
| `OPERATOR_EMAIL` | Required login address, trimmed and lowercased. |
| `OPERATOR_PASSWORD_HASH` | Required bcrypt hash ($2b$ or $2a$, cost 10–15). Never set a plaintext password here. |
| `SESSION_SECRET` | Required cookie signing key, at least 32 non-whitespace characters. Generate 32 random bytes independently of the webhook secret. |
| `DEMO_MODE` | `false` by default. Only `true` enables the local simulator and worker failure injection. |
| `MONGODB_TEST_URI` | Required in test mode. The database name must end in `_test`. Test mode never falls back to the normal URI. |
| `PORT`             | API port, default 4000. Vite reads this setting for its proxy. Restart both processes after changes.        |

Include an explicit database name using letters, digits, underscores or hyphens. Use a separate database user limited to the test database when running database tests.

Complete the operator setup below before starting. A successful `GET /api/health` returns HTTP 200 and `{"status":"ok"}`. The API returns 503 when Mongoose reports a lost connection. If the initial connection fails, the API never opens its port. Check the server logs, database availability, credentials and Atlas network access.

## Operator setup

Set `OPERATOR_EMAIL` in `server/.env`, for example `operator@example.org`. For the local demo set `DEMO_MODE=true`. From the repository root after
`npm ci`, use PowerShell 7 to generate credentials for this terminal without
printing them or putting your password in shell history. Choose a long unique password.

```powershell
$password = Read-Host 'Operator password' -AsSecureString
try {
  $env:OPERATOR_PASSWORD_HASH = [System.Net.NetworkCredential]::new('', $password).Password |
    node -e 'const p = require("node:fs").readFileSync(0,"utf8").replace(/\r?\n$/, ""); if (!p || Buffer.byteLength(p)>72) throw Error("Use 1 to 72 UTF-8 bytes"); process.stdout.write(require("bcrypt").hashSync(p,12))'
  if ($LASTEXITCODE -ne 0) { throw 'Hash generation failed' }
  $env:SESSION_SECRET = node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))'
  $env:RAZORPAY_WEBHOOK_SECRET = node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))'
} finally {
  $password.Dispose()
  Remove-Variable password
}
```

Run `npm run dev` in that terminal and open the Vite URL. Sign in with your configured email and the password typed at the prompt. These temporary settings override file values and expire when you close the terminal. For a persistent setup, supply all three generated values privately in `server/.env` instead. Keep the same values across restarts for persistent
sessions. For deployment use private environment settings, HTTPS and a loopback reverse
proxy that overwrites forwarded headers. Block direct external access to the API port.
Production rejects plain HTTP on session routes with 403. Use the HTTP walkthrough
below only in development. A 503 during logout means revocation is unconfirmed.
Rotating SESSION_SECRET invalidates cookies. Rotate it when changing the password.

## Authenticated Postman walkthrough

Use an isolated database such as `mongodb://127.0.0.1:27017/relayguard_demo` for `MONGODB_URI`.
Set `DEMO_MODE=true` and a private local webhook secret in `server/.env`. Run
`npm run dev -w server`. Demo mode binds the API to IPv4 loopback. Keep any proxy private.

1. Set `origin` to `http://127.0.0.1:4000`. Use this same hostname throughout.
   GET `{{origin}}/api/health` should return 200 and GET `{{origin}}/api/auth/me` should return 401 before login.
2. POST `{{origin}}/api/auth/login` as raw JSON with `email` and `password` using private
   Postman variables. Keep the cookie jar enabled. Never export secrets or saved login bodies.
3. Expect 200. Save the returned `csrfToken` privately as `csrf`. GET `{{origin}}/api/auth/me`
   should return the same operator and token, even after a server restart within 30 minutes.
4. Set `X-CSRF-Token: {{csrf}}` on every simulator request, replay and logout. Try omitting it
   once after login to verify 403. After testing, POST `{{origin}}/api/auth/logout`
   with the header and no body. Verify 200 then 401 on me. Log in again after expiry.

In Postman set `base` to `http://127.0.0.1:4000/api/simulator/purchases` (adjust PORT).
Send **POST** `{{base}}` with Body → raw → JSON. No signature header is needed in Postman.
Each creation requests 100 credits for ₹499 for `demo_user`. A 201 means the purchase was saved.
Copy `original.orderId` into `orderId`. Check each entry in `deliveries` for the sent
IDs and receiver HTTP status. A null status means transport failed and receipt is uncertain.
Even a 200 only confirms receipt. Verify fulfilment in the credit ledger.

| JSON body | Receiver HTTP | Expected outcome with normal processing |
| --- | --- | --- |
| `{}` or `{"scenario":"normal"}` | 200 | One event and one grant |
| `{"scenario":"duplicate"}` | 200, 200 | Identical redelivery, one event |
| `{"scenario":"concurrent"}` | Ten 200s | Ten parallel sends, one event and one grant |
| `{"scenario":"new-event"}` | 200, 200 | Two event IDs for one payment, one grant |
| `{"scenario":"invalid-signature"}` | 401 | No event |
| `{"scenario":"malformed-json"}` | 400 | Valid signature over invalid JSON, no event |
| `{"scenario":"conflict"}` | 200, 409 | Changed amount rejected, original can complete |
| `{"scenario":"wrong-amount"}` | 200 | Fresh event fails with AMOUNT_MISMATCH |
| `{"scenario":"wrong-currency"}` | 200 | Fresh event fails with CURRENCY_MISMATCH |
| `{"scenario":"unknown-order"}` | 200 | Fresh event fails with UNKNOWN_ORDER |

For paired sends the second request requires a 200 on the original. To resend after restart,
**POST** `{{base}}/{{orderId}}/deliveries` with `{}` for the original or any scenario above.
Resending an existing event never resets its state. A fresh event is separate work.

### Inspect and replay a failed purchase

1. While logged in, POST `{{base}}` with `{"failureMode":"PERSISTENT"}`. Save
   `original.eventId` and `original.orderId` as `eventId` and `orderId`.
   Set `mgmt` to `{{origin}}/api/management`. Only the simulator steps need demo mode.
2. GET `{{mgmt}}/dashboard` and `{{mgmt}}/events?orderId={{orderId}}`.
   Wait for FAILED after retries and recovery. GET `{{mgmt}}/events/{{eventId}}`
   and `{{mgmt}}/events/{{eventId}}/attempts`. Record the current cycle.
3. PATCH `{{base}}/{{orderId}}` with `{"failureMode":"NORMAL"}` to remove the
   simulated failure. POST `{{mgmt}}/events/{{eventId}}/replay` with the CSRF
   header and raw JSON `{"expectedCycle":1}`, substituting the observed cycle.
   Expect 202 with the next cycle. Repeating the same body should return 409.
4. Refresh detail until COMPLETED. Check attempts across both cycles and GET
   `{{mgmt}}/credits/grants?orderId={{orderId}}` for one grant. GET
   `{{mgmt}}/credits/balances/demo_user` for totals across all purchases.

### Manual database checks

1. Create a concurrent purchase. In MongoDB filter `webhook_events` and `credit_grants` by
   the returned order ID. Expect one completed event and one 100-credit grant. Restart
   the API, resend the original and confirm the same IDs and unchanged counts.
2. Create with `{"failureMode":"TEMPORARY"}`. Check `processing_attempts` by event ID.
   Expect one failed attempt, then success after the five-second retry delay.
3. Create with `{"failureMode":"PERSISTENT"}`. During RETRYING send **PATCH**
   `{{base}}/{{orderId}}` with `{"failureMode":"NORMAL"}` to allow the next attempt.
   PATCH accepts only failureMode, with NORMAL, TEMPORARY or PERSISTENT.
4. Leave a separate persistent purchase unchanged. Expect three failed attempts with
   five- and ten-second delays. Allow up to three further 30-second lease expiries plus
   polling time for read-only recovery. With an empty available ledger expect FAILED,
   MISSING_GRANT and zero grants. Switching to NORMAL cannot reopen a terminal event.

Restart with `DEMO_MODE=false` to remove controls and injection. Stored history remains
and the worker continues processing eligible events.

## Verify the recovery workflow

Run `npm test` for the fast suite. To exercise MongoDB, configure both database URIs in `server/.env` and run `npm run test:integration` from the repository root. Only the explicit `MONGODB_TEST_URI` is used for connections. Its database name must end in `_test`. The suite generates temporary credentials and starts its own loopback receiver.

The [integration guide](docs/testing.md) explains how the tests isolate worker queues and verify that ten concurrent replay requests and ten redeliveries leave one 100-credit grant.

## Development commands

| Command             | Purpose                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `npm test`          | Run both server and frontend test suites. No database required. |
| `npm test -w server` | Run server tests with controlled timing and mocked webhook and worker storage. No database required. |
| `npm test -w client` | Run the frontend tests with Vitest and jsdom. No database required. |
| `npm run test:integration` | Run the isolated MongoDB integration suite. |
| `npm run typecheck` | Check both TypeScript workspaces.                                                           |
| `npm run lint`      | Run ESLint.                                                                                 |
| `npm run format`    | Format source and documentation with Prettier.                                              |
| `npm run build`     | Compile the API and build the client into their respective dist directories.                |
| `npm start`         | Run the compiled API and worker. The client build needs a static host forwarding /api to the API. |

The [foundation tests](server/tests/foundation.test.ts) cover HTTP readiness, raw-body handling and configuration. See the [database verification checklist](docs/data-model.md#database-verification) for checks that require MongoDB.

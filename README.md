# RelayGuard

RelayGuard is a payment fulfilment recovery project. The target scenario is a ₹499 payment for 100 SaaS credits. A stored webhook confirms receipt, while a matching credit grant proves the purchase was fulfilled.

## Current progress

The React status page polls Express every two seconds. Phase 2 adds Mongoose models for orders, webhook events, credit grants and processing attempts. The API waits for MongoDB and model initialization before listening.

Alongside `GET /api/health`, Phase 3 adds `POST /api/webhooks/razorpay`. Send a JSON `payment.captured` event with `X-Razorpay-Signature` and `X-Razorpay-Event-Id`. A 200 confirms storage or a matching redelivery.

Phase 4 starts a serial worker automatically with the API. It processes existing due events as well as new arrivals. A matching order must already exist. Unknown orders fail immediately. The worker checks purchase terms, grants credits once per order and recovers expired claims. See [worker lifecycle](docs/architecture.md#worker-lifecycle) for retries and shutdown. The simulator, operator authentication and manual replay remain planned.

## Documentation

| Guide                                | Question it answers                                                         |
| ------------------------------------ | --------------------------------------------------------------------------- |
| [Architecture](docs/architecture.md) | What runs today, and how will a ₹499 purchase survive a crash?              |
| [Decision log](docs/decision.md)     | Why did we choose this design, and what would make us reconsider it?        |
| [Data model](docs/data-model.md)     | Which fields identify a purchase, and which duplicates does MongoDB reject? |

## Run locally

Use Node.js 22.12 or newer in the 22.x line, npm and a running MongoDB instance or an accessible Atlas cluster. From the repository root in PowerShell, run the following on first setup.

```powershell
npm ci
Copy-Item server/.env.example server/.env
```

Edit `server/.env` before starting. The example targets local MongoDB. For Atlas use a URI such as `mongodb+srv://USER:PASSWORD@HOST/relayguard?retryWrites=true` and supply a separate URI for tests. Encode special characters in credentials. Keep credentials out of Git and client variables.

| Variable           | Meaning                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI`      | Required normal connection. The database name cannot end in `_test`.                                        |
| `RAZORPAY_WEBHOOK_SECRET` | Required server-only signing secret. For the planned payment simulator, generate a random secret locally and use the same value for signing and verification. No real Razorpay account is required. |
| `MONGODB_TEST_URI` | Required in test mode. The database name must end in `_test`. Test mode never falls back to the normal URI. |
| `PORT`             | API port, default 4000. Vite reads this setting for its proxy. Restart both processes after changes.        |

Include an explicit database name using letters, digits, underscores or hyphens. Use a separate database user limited to the test database when running database tests.

Run `npm run dev` and open the local URL printed by Vite. A successful `GET /api/health` returns HTTP 200 and `{"status":"ok"}`. The API returns 503 when Mongoose reports a lost connection. If the initial connection fails, the API never opens its port. Check the server logs, database availability, credentials and Atlas network access.

## Development commands

| Command             | Purpose                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `npm test`          | Run Vitest and Supertest with controlled timing and mocked webhook and worker storage. No database required. |
| `npm run typecheck` | Check both TypeScript workspaces.                                                           |
| `npm run lint`      | Run ESLint.                                                                                 |
| `npm run format`    | Format source and documentation with Prettier.                                              |
| `npm run build`     | Compile the API and build the client into their respective dist directories.                |
| `npm start`         | Run the compiled API and worker. The client build needs a static host forwarding /api to the API. |

The [foundation tests](server/tests/foundation.test.ts) cover HTTP readiness, raw-body handling and configuration. See the [database verification checklist](docs/data-model.md#database-verification) for checks that require MongoDB.

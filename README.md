# RelayGuard

RelayGuard is a payment fulfilment recovery project. The target scenario is a ₹499 payment for 100 SaaS credits. A stored webhook confirms receipt, while a matching credit grant proves the purchase was fulfilled.

## Phase 1

The React status page polls an Express readiness endpoint every two seconds. The API waits for MongoDB before listening. Webhook ingestion, business models, the worker, operator authentication and replay are planned for later phases. No payment is accepted by this build.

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
| `MONGODB_TEST_URI` | Required in test mode. The database name must end in `_test`. Test mode never falls back to the normal URI. |
| `PORT`             | API port, default 4000. Vite reads this setting for its proxy. Restart both processes after changes.        |

Include an explicit database name using letters, digits, underscores or hyphens. Use a separate database user limited to the test database when running database tests.

Run `npm run dev` and open the local URL printed by Vite. A successful `GET /api/health` returns HTTP 200 and `{"status":"ok"}`. The API returns 503 when Mongoose reports a lost connection. If the initial connection fails, the API never opens its port. Check the server logs, database availability, credentials and Atlas network access.

## Development commands

| Command             | Purpose                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `npm test`          | Run Vitest and Supertest smoke tests with controlled readiness. No database required.       |
| `npm run typecheck` | Check both TypeScript workspaces.                                                           |
| `npm run lint`      | Run ESLint.                                                                                 |
| `npm run format`    | Format source and documentation with Prettier.                                              |
| `npm run build`     | Compile the API and build the client into their respective dist directories.                |
| `npm start`         | Run the compiled API only. The client build needs a static host forwarding /api to the API. |

The server separates Express setup in `server/src/app.ts` from startup and shutdown in `server/src/server.ts`. This lets HTTP tests run without opening the application port or connecting to a database. The webhook path reserves the original request bytes before general JSON parsing and returns 404 until a receiver is implemented.

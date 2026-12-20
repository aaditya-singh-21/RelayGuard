# RelayGuard operations console

Run `npm ci` and follow the [operator setup](../README.md#operator-setup). Start both workspaces with `npm run dev` from the repository root. Open the Vite URL and use the same hostname throughout. The Vite proxy handles /api. For a static production build, serve client/dist with an index.html fallback for application routes and forward /api to Express on the same origin.

The browser keeps the operator identity, CSRF token and recent simulator reports in memory. A reload restores identity through /api/auth/me. A reload loses the delivery reports and before-purchase balance readings. Sign-out or expiry clears protected data. A failed logout leaves server revocation unconfirmed. Retry after service recovery.

## Recover a purchase in the browser

Use an isolated demo database with demo mode enabled. No live payment provider is involved.

1. Open **Payment sandbox**. Choose the normal delivery scenario and Persistent failure mode. Select **Create and deliver purchase** once. Creation also sends the notification. If the result is uncertain, check Events before creating another order.
2. Compare the saved purchase (201), webhook response (200) and grant evidence. Record the original order ID. The sandbox measures the actual demo_user balance before submission.
3. Open **Inspect event**. Expect three attempts with delays of five and ten seconds. Processing can continue through three 30-second recovery intervals. Allow about 105 seconds plus scheduling and database time. Recovery counts are separate from attempt history.
4. Once the event is Failed, choose **Open order in sandbox** and **Restore normal processing**. Return to the event and confirm **Replay event**. A 202 queues a new cycle. A 409 means the observed cycle changed or is no longer eligible.
5. Check that cycle 1 remains visible and cycle 2 completes. Use **Check order** to verify exactly one 100-credit grant for the order and payment.
6. Return to **Payment sandbox** and choose **Resend 10 concurrently** on the existing purchase. Inspect the ten responses. Confirm the order still has one grant and compare the balance before and after redelivery. Other purchases by the same customer can change this all-time total.

After a reload, paste the original order ID into **Existing purchase** and select it. The API has no purchase listing or mode lookup. The console shows the last mode confirmed by creation or update in this session. A resend can generate other event IDs and, for unknown-order, another order ID. Follow the delivered IDs in the report. A rejected delivery may have no event to inspect.

## Investigation

Event search matches a literal substring of an event, payment or order ID. Grant filters use exact matches. Dates use the browser time zone and include both selected days. The API receives an exclusive upper bound at the start of the following day. The balance lookup covers all grants for one user across all dates. API connectivity reflects database readiness only.

Run `npm test -w client` for frontend tests. The root `npm test` command runs the separate server suite. See [testing](../docs/testing.md) for isolated database checks.

# RelayGuard HTTP API

Use JSON and the same host throughout. See the [Postman walkthrough](../README.md#authenticated-postman-walkthrough).
All paths below include the /api prefix. Times in responses are UTC ISO 8601 unless specified.
Amounts are integer paise. A credit grant is the evidence of fulfilment.

## Implemented through Phase 7

GET /api/health is public and returns 200 `{"status":"ok"}` or 503
`{"status":"unavailable"}`. POST /api/webhooks/razorpay uses the raw body,
X-Razorpay-Signature and X-Razorpay-Event-Id. It has no operator session requirement.

Operator requests use the signed relayguard.sid cookie. It is host-only, HttpOnly,
SameSite=Lax and Secure in production. The session expires 30 minutes from login.
Use X-CSRF-Token with the value from login or me on all protected mutations.
Login itself requires JSON and no existing session. Do not pass credentials in URLs.

Errors use `{"error":"Authentication required"}` or another short message.
Common statuses are 400 invalid request, 401 absent or expired authentication,
403 missing or incorrect CSRF token, 404 route or resource absent, 413 body too
large, 415 unsupported encoding, 500 internal error and 503 session unavailable.
In production, auth, management and enabled simulator routes require HTTPS.
Plain HTTP returns 403 `{"error":"HTTPS required"}` before session access.
Only a trusted loopback proxy may report HTTPS via X-Forwarded-Proto.
Local development permits HTTP.

Session lookup, regeneration, login save or logout deletion failures before
headers are sent return 503 `{"error":"Session unavailable"}`. A failed login save
issues no cookie and is not retried at response end. A failed logout leaves
revocation unconfirmed. Retry logout when storage recovers. After headers are
sent, a storage failure produces a warning and cannot change the response.

### Authentication

| Method and path | Inputs | Success | Other outcomes |
| --- | --- | --- | --- |
| POST /api/auth/login | Public. Strict JSON object with email and password strings, no query. Email normalized, password 1–72 UTF-8 bytes. | 200 identity below, new cookie and token | 400 malformed, 401 Invalid credentials for either field, 403 HTTPS required, 429 Too many login attempts, 503 |
| GET /api/auth/me | Session, no parameters | 200 identity and current token | 401, 403, 503 |
| POST /api/auth/logout | Session and CSRF header, no body required | 200 `{"status":"ok"}`, cookie cleared and record destroyed | 401, 403, 503 |

```json
{"operator":{"email":"operator@example.org"},"csrfToken":"<session-specific token>"}
```

Login allows five unsuccessful attempts per IP per 15-minute window per API process.
Successful requests are deducted. Respect Retry-After on 429. A new login replaces
the session presented by that client. Obtain the new token before issuing more writes.

### Simulator

All three operations require DEMO_MODE=true, session, CSRF header and a ready
database. Disabled routes return 404. Unavailable storage returns 503 at readiness.
Use JSON, no query parameters or extra fields. Use the returned original orderId.

| Method and path | Body | Success |
| --- | --- | --- |
| POST /api/simulator/purchases | Optional scenario and failureMode, default normal and NORMAL | 201 saved purchase with delivery report and failureMode |
| POST /api/simulator/purchases/:orderId/deliveries | Optional scenario, default normal | 200 delivery report without failureMode |
| PATCH /api/simulator/purchases/:orderId | Exactly `{"failureMode":"NORMAL"}`, TEMPORARY or PERSISTENT | 200 `{"orderId":"order_1","failureMode":"NORMAL"}` |

Invalid order format or inputs return 400. Unknown purchases return 404. TEMPORARY
injects on the first eligible attempt number one. PERSISTENT affects each eligible
attempt until changed. Changing mode cannot replay a terminal event.

```json
{
  "original":{"orderId":"order_1","paymentId":"pay_1","eventId":"evt_1"},
  "deliveries":[{"orderId":"order_1","paymentId":"pay_1","eventId":"evt_1","status":200,"response":"ok"}],
  "failureMode":"NORMAL"
}
```

Each delivery shows the actual IDs sent. Transport failures replace response with
`"error":"Delivery failed"` and set status to null. Receipt is then uncertain.
The outer success status reports the simulator operation, independently of the
receiver result or subsequent worker outcome.

| scenario | Expected receiver status and effect |
| --- | --- |
| normal | 200 original |
| duplicate | 200 twice, one event |
| concurrent | Ten identical sends, normally ten 200s |
| new-event | 200 twice, distinct events for one purchase |
| conflict | 200 then 409 for changed details under the same event ID |
| invalid-signature | 401 before storage |
| malformed-json | 400 after signature verification |
| wrong-amount, wrong-currency, unknown-order | 200 for a fresh event, then permanent business failure |

Paired deliveries stop if the first does not return 200. Receiver storage uncertainty
appears as 503 inside the report. Resending an existing ID never resets processing.

## Management and manual recovery

All seven routes require the operator session and ready storage. POST also requires
the session CSRF header. Management works independently of demo mode.
Apply the same JSON error format and common statuses above. Reject unknown parameters,
invalid IDs, dates or pagination with 400. Use 503 for unavailable storage. Missing
individual resources return 404. Empty lists return 200 with an empty items array.

### Shared list and filter rules

Lists accept page (integer starting at 1, default 1) and pageSize (1–100, default 25).
Return `{"items":[],"page":1,"pageSize":25,"total":0}` where total counts all matches.
Filters combine with AND. Date ranges accept optional ISO timestamps from (inclusive)
and to (exclusive), with from earlier than to. Provider IDs use 1–128 ASCII letters,
digits, underscores or hyphens. User IDs are nonblank URL-encoded strings.

### GET /api/management/dashboard

Optional from and to. Count events by creation time and current status, and grants
by grant creation time. Return 200 with all status buckets, including zeroes.

```json
{"events":{"PENDING":0,"PROCESSING":0,"RETRYING":0,"FAILED":1,"COMPLETED":2},"grantCount":1,"purchasedCredits":100}
```

### GET /api/management/events

List with date range on createdAt, optional status (one dashboard bucket), orderId,
paymentId and q (1–128 characters, literal case-insensitive substring of event,
payment or order ID, excluding NUL). Sort newest createdAt first then eventId ascending. Return
200 with the list envelope and event objects as below.

### GET /api/management/events/:eventId

No query. Return 200 with one event or 404. Exclude raw bodies, cookies and lock tokens.
Nullable scheduling and error fields are null when absent. Only detail responses
add these two keys to the event fields shown in the list.

- `order` shows the stored purchase with the event's exact orderId, or null if
  absent. Keep the event amount and currency separate so discrepancies are visible.
- `creditGrant` shows the ledger entry matching **both** orderId and paymentId,
  or null if no such entry exists. A grant for another payment on the same order
  does not qualify. Read the ledger independently of event status.

Use 503 for failed lookups. Fetch history separately from the attempts endpoint.
For an unknown order with no matching grant, the response looks like this

```json
{
  "eventId":"evt_1","paymentId":"pay_1","orderId":"order_1","amountPaise":49900,
  "currency":"INR","status":"FAILED","cycle":1,"attemptCount":1,"recoveryCount":0,
  "nextAttemptAt":null,"lastError":{"code":"UNKNOWN_ORDER","message":"Order not found."},
  "createdAt":"2026-12-20T10:00:00Z","updatedAt":"2026-12-20T10:00:01Z",
  "order":null,"creditGrant":null
}
```

For a fulfilled purchase, the two detail fields could look like this

```json
{
  "order":{"orderId":"order_2","userId":"demo_user","amountPaise":49900,"currency":"INR","credits":100,"createdAt":"2026-12-20T10:01:00Z"},
  "creditGrant":{"orderId":"order_2","paymentId":"pay_2","userId":"demo_user","credits":100,"createdAt":"2026-12-20T10:02:00Z"}
}
```

### GET /api/management/events/:eventId/attempts

List across all cycles, optionally narrowed by positive integer cycle. Sort by cycle
then attemptNumber ascending. Unknown event returns 404. Return 200 with list items
like the following. Outcomes are STARTED, SUCCEEDED, FAILED or INTERRUPTED.
finishedAt and errorCode may be null.

```json
{"eventId":"evt_1","cycle":1,"attemptNumber":1,"outcome":"FAILED","errorCode":"UNKNOWN_ORDER","startedAt":"2026-12-20T10:00:00Z","finishedAt":"2026-12-20T10:00:01Z"}
```

### POST /api/management/events/:eventId/replay

Require X-CSRF-Token and JSON `{"expectedCycle":1}` with a positive integer.
Use the cycle from a fresh event detail response. The incremented cycle must
fit in a JavaScript safe integer. For example, with the operator cookie set,

```http
POST /api/management/events/evt_1/replay HTTP/1.1
Content-Type: application/json
X-CSRF-Token: {{csrf}}

{"expectedCycle":1}
```

One atomic update must match eventId, status FAILED and the expected cycle. Increment
cycle once, set status PENDING, reset attemptCount and recoveryCount to zero,
set nextAttemptAt to now and clear lastError, lockToken and lockedUntil. Preserve
original payment facts, every prior processing attempt and every grant. Only the
worker may fulfil the purchase using the existing unique ledger constraints.

Return 202 `{"eventId":"evt_1","status":"PENDING","cycle":2,"attemptCount":0,"recoveryCount":0}`
for the queued transition. Return 404 for an unknown event or 409
`{"error":"Event is not replayable"}` for a stale cycle, non-failed state or
losing concurrent request. Never reset an in-progress cycle.
After a timeout or 503, check detail and history before deciding whether to
retry. A 202 confirms queueing. Check the ledger for fulfilment.

### GET /api/management/credits/grants

List with date range on createdAt and optional exact userId, orderId and paymentId.
Sort newest createdAt first then orderId ascending. Return 200 with list items like
`{"orderId":"order_1","paymentId":"pay_1","userId":"demo_user","credits":100,"createdAt":"2026-12-20T10:01:00Z"}`.

### GET /api/management/credits/balances/:userId

No query. Return 200 `{"userId":"demo_user","purchasedCredits":100,"grantCount":1}`.
Sum credits from matching grants only, across all time. Return both counts as zero
when there are no grants. This does not track spending or available credits.

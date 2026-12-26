# API contract: Payment, chat and release (F-05)

All routes use `withRequest` (session, `origin` check on POST, `requestId`, audit), answer JSON with
`Cache-Control: no-store`, and keep the common error shape `{ code, message, requestId }`. An order that the caller cannot
see is always `404 ORDER_NOT_FOUND` (never 403), as in F-04.

## 1. `GET /api/orders/[id]/payment-details` (#68)

| Caller | When | Answer |
| --- | --- | --- |
| Buyer | `state ∈ DETAILS_STATES` | `200 PaymentDetails`; the first time, an `AuditLog` row |
| Buyer | any other state | `409 ORDER_STATE_NOT_ALLOWED` (no detail) |
| Seller | any state but `CREATED` | `200 PaymentDetails` (their own copy: the account the buyer received) |
| Seller | `CREATED` | `409 ORDER_STATE_NOT_ALLOWED`: nobody gets the details before the deposit (FR-002, SC-005) |
| Arbiter, stranger, no session | — | `404 ORDER_NOT_FOUND` / `401 UNAUTHENTICATED` |

`PaymentDetails = { methodCode, methodLabel, fields: { label, value }[], fiatAmount, fiatCurrency, reference,
paymentDeadlineAt }`. `reference` is the last 8 hex characters of the order id, upper case, as `XXXX-XXXX`: the random
part of the uuid v7, never its timestamp (`research.md` §5). Nothing else from the order is repeated here.

## 2. `POST /api/orders/[id]/payment-notice` (#69)

The body is empty. It answers `200 BuiltTransaction` (`{ id, action: "MARK_PAID", unsignedXdr, txHash, expiresAt }`):
the same build while it is valid and names the buyer's latest receipt, a new one after it expires or after a newer
receipt. An older build is left to the network: only one notice can move the order, and a second one that lands raises
no alert.

| Code | Status | When |
| --- | --- | --- |
| `ORDER_NOT_FOUND` | 404 | Not a party |
| `ACTOR_NOT_ALLOWED` | 403 | The seller |
| `ORDER_STATE_NOT_ALLOWED` | 409 | Not `IN_CUSTODY` |
| `DEADLINE_PASSED` | 409 | After `paymentDeadlineAt` |
| `ORDER_ON_HOLD` | 409 | Held |
| `ESCROW_UNAVAILABLE` | 503 | Trustless Work did not build, or built anything but exactly this notice (nothing stored, operator alerted) |

Then the existing `POST …/escrow-transactions/[txId]/submit { signedXdr }` → `202` and `POST …/confirm`. Submit
refuses with `DEADLINE_PASSED` when the time of sending is after the deadline.

## 3. `POST /api/orders/[id]/release` (#70)

The same shape, `action: "APPROVE_AND_RELEASE"`. Only the seller, only in `PAYMENT_MARKED`, before
`confirmationDeadlineAt`.

| Code | Status | When |
| --- | --- | --- |
| `ORDER_NOT_FOUND` | 404 | Not a party |
| `ACTOR_NOT_ALLOWED` | 403 | The buyer |
| `ORDER_STATE_NOT_ALLOWED` | 409 | Not `PAYMENT_MARKED` |
| `DEADLINE_PASSED` | 409 | After `confirmationDeadlineAt` |
| `ORDER_ON_HOLD` | 409 | Held |
| `ESCROW_UNAVAILABLE` | 503 | Trustless Work did not build |

Submit and confirm are the existing routes; submit refuses with `DEADLINE_PASSED` when the time of sending is after the
deadline. A `send-transaction` answer of `ESCROW_ALREADY_RELEASED` keeps the transaction
`SUBMITTED` with that `errorCode`; the confirm answer then reflects what the chain shows.

## 4. `GET|POST /api/orders/[id]/messages` (#72)

- `GET ?limit=<1..50>` → the latest page. `GET ?before=<messageId>&limit=…` → the page just older than that message
  (to scroll back; repeat until `hasOlder` is false). `GET ?after=<messageId>&limit=…` → the messages newer than it
  (the poll). `before` and `after` together → `400 VALIDATION_FAILED`.
- Answer: `200 { messages: ChatItem[], hasOlder: boolean, canWrite: boolean, nextPollSeconds: 5 }`. Each page is
  oldest first, ordered by `(createdAt, id)`. The arbiter in `IN_DISPUTE` can page back to the first message.
- `ChatItem = { id, author: { role: "buyer" | "seller", displayName, shortAddress }, body, createdAt }`.
- `POST { body }` → `201 ChatItem`.

| Code | Status | When |
| --- | --- | --- |
| `ORDER_NOT_FOUND` | 404 | Not a party; the arbiter outside `IN_DISPUTE` |
| `ACTOR_NOT_ALLOWED` | 403 | The arbiter writing |
| `ORDER_STATE_NOT_ALLOWED` | 409 | Writing in `COMPLETED` or `CANCELLED` |
| `VALIDATION_FAILED` | 400 | Empty after cleaning, or over 1000 characters |
| `CHAT_RATE_LIMITED` | 429 | 10 messages in the last 60 s; body has `retryAfterSeconds`, header `Retry-After` |
| `FILE_TOO_LARGE` | 413 | Body over 16 KiB (the existing `readLimitedBody`) |

## 5. Order and escrow views (existing routes, extended)

`GET /api/orders/[id]` adds `result` for `COMPLETED`: `{ gross, protocolFee, platformFee, net, excessReturned,
transactions: { action, txHash }[] }`. It is built from the `MoneyMovement` and `EscrowTransaction` rows, never from
Trustless Work.

It also adds, for every order (#73 review):

- `isHeld: boolean`. A held order answers `actions: []`: nothing is offered until the hold is lifted (OD-B19, OD-B20).
- `inFlight: { id, action } | null`: the caller's own `MARK_PAID` (buyer, order `IN_CUSTODY`) or `APPROVE_AND_RELEASE`
  (seller, order `PAYMENT_MARKED`) that was sent and has not moved the order yet: `SUBMITTED`, or `CONFIRMED` with no
  transition citing it. Only when the caller requested it and signs it; never for the other party or the arbiter;
  never the XDR. The page follows it with `POST …/confirm` (phase, no button) after a reload or in another tab;
  `FAILED` or `EXPIRED` gives the button back.

The order room shows no amount in the *What comes next* text of a `COMPLETED` order (the result has the real ones),
and the paying buyer sees one countdown, in the payment area (FR-005).

## 6. Scheduler step (internal, F-13 #58)

Not a step of every tick. Inside the hourly reconciliation of closed orders that #58 already runs (closed in the last
`EXCESS_WATCH_DAYS`, not reconciled in the last hour), right after `reconcileOrder` for a `COMPLETED` order →
`returnExcess(orderId)`.

- 0 extra Trustless Work calls unless the database shows an excess of at least `MIN_EXCESS`; then 4 (balance, chain
  read, build, send), started only with 4 left in the budget.
- Counted in the tick's budget of 30 calls.
- Adds one count to the `cron.tick` log: `excessReturned`.

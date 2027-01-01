# API contract: Cancellation and time limits (F-06)

All routes use `withRequest` (session, `origin` check on POST, `requestId`, audit), answer JSON with
`Cache-Control: no-store`, and keep the common error shape `{ code, message, requestId }`. An order the caller cannot see
is always `404 ORDER_NOT_FOUND`, as in F-04 and F-05.

## 1. `POST /api/orders/[id]/cancel` (#75, #76)

Body (zod, strict):

```json
{ "declaration": { "accepted": true, "textVersion": "v1" } }
```

`declaration` is required for the buyer and refused for the seller (the seller's body is `{}`). `textVersion` must be the
current `v1`.

| Answer | When |
| --- | --- |
| `200 { state: "CANCELLED", isSettling: false }` | `CREATED` with no escrow and no live deposit build: cancelled at once |
| `202 { state, isSettling: true }` | Accepted; funds may return (custody, a partial deposit, or a deposit build still alive). The scheduler finishes it |
| `200` / `202` with the same body | The same cancellation asked again (idempotent) |

| Code | Status | When |
| --- | --- | --- |
| `ORDER_NOT_FOUND` | 404 | Not a party |
| `ACTOR_NOT_ALLOWED` | 403 | The seller in `IN_CUSTODY` (BR-11) |
| `TRANSITION_NOT_ALLOWED` | 409 | `PAYMENT_MARKED`, `IN_DISPUTE` or final |
| `DECLARATION_MISSING` | 409 | Buyer without the declaration, or another text version |
| `DEADLINE_PASSED` | 409 | At or after the state's deadline (FR-028) |
| `TRANSACTION_IN_FLIGHT` | 409 | A deposit or a notice is `SUBMITTED`, or a notice is `CONFIRMED` without its move |
| `SETTLEMENT_PENDING` | 409 | Another settlement is already accepted (e.g. a timeout) |
| `ORDER_ON_HOLD` | 409 | Held |
| `SETTLEMENT_UNAVAILABLE` | 503 | `IN_CUSTODY` and the platform keys are not configured (FR-029). In `CREATED` the cancel is accepted and a return, if any, waits for the keys |

## 2. `POST /api/offers/[id]/orders` (existing, #76)

New refusal, before any liquidity is taken:

| Code | Status | When |
| --- | --- | --- |
| `BUYER_PAUSED` | 409 | The user is in the buyer pause of `OD-B24`; message: "You cancelled or let time run out on 3 orders in 24 hours. You can buy again later." |

## 3. `GET /api/me` (existing, #76)

Adds `buyerPausedUntil: string | null` (ISO 8601, UTC). The screen formats it in the user's local time.

## 4. `GET /api/orders/[id]` (existing, #79)

The screen uses `isSettling`, `actions` (`BUYER_CANCELLATION` or `SELLER_CANCELLATION` when allowed, now hidden from the deadline on), `deadlineAt` and `history`
(reason, actor and `txHash` of the last transition; the `txHash` of a cancellation is its return, the resolve).

Changes (#76):

- `result` is also returned for `CANCELLED` orders, with the same shape as for `COMPLETED` (`tradeResultSchema`), from the
  money rows only: `gross` = what left the escrow, `protocolFee`, `platformFee`, `net` = what the seller received,
  `excessReturned`, `transactions` (every confirmed one of the order, such as `DEPLOY`, `FUND`, `DISPUTE`, then the return
  `RESOLVE_DISPUTE`, with `txHash`). The amounts are `null` when nothing was returned or the rows do not add up: a
  cancellation with no return also gets a `result`, with `null` amounts. Before this, `result` was returned only for
  `COMPLETED`.
- `isSettling` is `false` on a final order, even when `settlementIntent` is kept.

The screen shows the result only when the move to `CANCELLED` has a `txHash` (the return), and asks again while the amounts
are `null`, as for a completed order. A cancellation without a return shows no result area and never waits for rows.

## 5. Scheduler (`GET /api/cron/tick`, existing)

No new route. The run's report gains `limits: { visited, decided, settled, deferred }`. Order of steps: transactions →
limits → closed share → events → open orders → more closed orders → challenges (research §7).

## 6. Calls to Trustless Work (server only)

| Call | Signer (server key) | Built body | Checked before signing |
| --- | --- | --- | --- |
| `POST /escrow/single-release/v2/dispute` | platform wallet | `{ contractId, signer: <platform>, reason }` | `dispute_escrow(<platform>, "CANCELLATION <orderId>" \| "CONFIRMATION_TIMEOUT <orderId>")` on the order's contract, source the platform |
| `POST /escrow/single-release/v2/resolve-dispute` | settlement resolver | `{ contractId, disputeResolver: <resolver>, distributions: [{ address: <seller>, amount: <balance> }] }` | `resolve_dispute(<resolver>, <TW fee address>, { <seller>: <balance stroops> })`, one entry |
| `POST /escrow/single-release/v2/withdraw-remaining-funds` | settlement resolver | existing (#71) | existing check |

Errors mapped: `ESCROW_ALREADY_IN_DISPUTE`, `ESCROW_NOT_IN_DISPUTE`, `ESCROW_ALREADY_RESOLVED`,
`ESCROW_ALREADY_RELEASED`, `ESCROW_OPENED_FOR_DISPUTE_RESOLUTION`, `ESCROW_AMOUNTS_TO_TRANSFER_SHOULD_BE_POSITIVE`
(research §4). Each one ends the visit; the next visit re-reads the chain.

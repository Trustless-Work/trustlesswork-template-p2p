# Contract: orders API

All answers carry `x-request-id`. Errors are `{ code, message, requestId }`. All need a session (401 `UNAUTHENTICATED`). `POST`
needs the `Origin` of the app (403 `ORIGIN_NOT_ALLOWED`). An invalid body or query gives 400 `VALIDATION_FAILED` and names the
fields.

| Endpoint | Input | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/offers/[id]/orders` | `NewOrder` | 201 `{ id }`, also when repeated | 400, 403, 404 `OFFER_NOT_FOUND`, 409, 503 (below) |
| `GET /api/orders` | `state`, `role`, `needsAction`, `cursor` | 200 `{ orders: OrderSummary[], nextCursor, now }` | 400 |
| `GET /api/orders/[id]` | — | 200 `OrderDetail` | 404 `ORDER_NOT_FOUND` |

`NewOrder` = `{ idempotencyKey, assetAmount, paymentMethodCode, paymentAccountId, platformFeePercent }`. `paymentAccountId` is the
account of a seller who accepts a buy offer, and null for a buyer. `platformFeePercent` is the one the person saw.

`OrderSummary` = `{ id, role, state, assetCode, assetAmount, fiatCurrency, fiatAmount, price, paymentMethodCode, counterparty:
{ displayName, shortAddress }, deadlineAt, needsAction, createdAt }`.

`OrderDetail` = `{ id, role, state, assetCode, assetAmount, fiatCurrency, fiatAmount, price, paymentMethodCode,
paymentWindowMinutes, protocolFeePercent, platformFeePercent, protocolFee, platformFee, estimatedNetAmount, buyer, seller,
isSettling, deadlineAt, actions, createdAt, history, now }`. `role` is `buyer`, `seller` or `arbiter`. `history` =
`[{ sequence, toState, actorRole, reason, createdAt, txHash }]`.

| Code of `POST` | Status | When |
| --- | --- | --- |
| `ARBITER_CANNOT_TRADE` | 403 | The arbiter tries |
| `OWN_OFFER`, `OFFER_SOLD_OUT`, `AMOUNT_OUT_OF_LIMITS`, `NOT_ENOUGH_LIQUIDITY` | 409 | `findTakeProblem` |
| `OFFER_UNAVAILABLE` | 409 | The other party is a platform wallet |
| `PAYMENT_METHOD_UNAVAILABLE` | 409 | The offer does not have it |
| `PAYMENT_ACCOUNT_UNAVAILABLE` | 409 | Foreign, archived, missing, or of another method or currency |
| `BUYER_TRUSTLINE_MISSING` | 409 | The buyer cannot receive the asset |
| `FEES_CHANGED` | 409 | The platform fee is not the one shown |
| `IDEMPOTENCY_KEY_REUSED` | 409 | Same key, other content |
| `STELLAR_UNAVAILABLE` | 503 | The trustline could not be read |

- `needsAction=true` and `needsAction=false` split the same list. Pages have 20 orders, newest first.
- 404 for unknown, malformed and foreign orders.
- No answer has payment details.

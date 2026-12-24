# Contract: offers API

All answers carry `x-request-id`. Errors are `{ code, message, requestId }`. All need a session (401 `UNAUTHENTICATED`). `POST`
needs the `Origin` of the app (403 `ORIGIN_NOT_ALLOWED`). An invalid body or query gives 400 `VALIDATION_FAILED` and names the
fields.

| Endpoint | Input | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/offers` | `NewOffer` | 201 `Offer` | 400, 403 `ARBITER_CANNOT_TRADE`, 409 `PAYMENT_ACCOUNT_UNAVAILABLE` |
| `GET /api/offers` | `direction` (required), `currency`, `method`, `amount`, `cursor` | 200 `{ offers: Offer[], nextCursor }` | 400 |
| `GET /api/offers/mine` | `cursor` | 200 `{ offers: OwnOffer[], nextCursor }` | 400 |
| `GET /api/offers/[id]` | — | 200 `Offer` | 404 `OFFER_NOT_FOUND` |
| `POST /api/offers/[id]/withdraw` | — | 204 | 404, 409 `OFFER_ALREADY_WITHDRAWN` |

`NewOffer` = `{ direction, fiatCurrency, price, minAmount, maxAmount, totalAmount, paymentWindowMinutes, paymentMethods }`, with
amounts as text and `paymentMethods` = `[{ methodCode, paymentAccountId }]`; the account is null in a buy offer.

`Offer` = `{ id, direction, situation, assetCode, fiatCurrency, price, minAmount, maxAmount, totalAmount, availableAmount,
paymentWindowMinutes, methodCodes, createdAt, author: { displayName, shortAddress }, isOwn }`.

`OwnOffer` = `Offer` and `orderCount`.

- `direction` is the one of the offer: the **Buy** tab asks for `SELL`.
- `amount` is in the asset: offers whose limits and available amount admit it.
- Pages have 20 offers, newest first. `nextCursor` is null in the last one.
- 404: unknown, or withdrawn and of somebody else. Withdrawing the offer of another person is always 404.

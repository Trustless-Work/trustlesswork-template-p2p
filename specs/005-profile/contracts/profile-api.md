# Contract: profile API

All answers carry `x-request-id`. Errors are `{ code, message, requestId }`. All need a session (401 `UNAUTHENTICATED`). `POST`
and `PATCH` need the `Origin` of the app (403 `ORIGIN_NOT_ALLOWED`). An invalid body gives 400 `VALIDATION_FAILED` and names the
fields, never their values.

| Endpoint | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/me` | — | 200 `{ id, walletAddress, displayName, isArbiter }` | — |
| `PATCH /api/me` | `{ displayName }`, text or null | 200, same as `GET` | 400 |
| `GET /api/payment-accounts` | — | 200 `{ accounts: Summary[] }`, newest first, not archived | — |
| `POST /api/payment-accounts` | `{ methodCode, fiatCurrency, label, details }` | 201 `Summary` | 400 |
| `GET /api/payment-accounts/[id]` | — | 200 `Summary` and `details`; `Cache-Control: no-store` | 404 |
| `PATCH /api/payment-accounts/[id]` | `{ label, details }`, both complete | 200 `Summary` | 400, 404 |
| `POST /api/payment-accounts/[id]/archive` | — | 204 | 404, 409 `PAYMENT_ACCOUNT_IN_USE` |

`Summary` = `{ id, methodCode, fiatCurrency, label, maskedValue }`.

404 is `PAYMENT_ACCOUNT_NOT_FOUND`: unknown, archived or of another user. The three cannot be told apart.

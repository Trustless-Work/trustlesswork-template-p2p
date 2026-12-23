# Contract: session API

All answers carry `x-request-id`. Errors are `{ code, message, requestId }`. `POST` requires the `Origin` of the app: otherwise
403 `ORIGIN_NOT_ALLOWED`. An invalid body gives 400 `VALIDATION_FAILED`.

| Endpoint | Access | Body | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /api/auth/challenge` | Public | `{ address }` | 201 `{ challengeId, message }` | 400 |
| `POST /api/auth/verify` | Public | `{ challengeId, signature }` (base64, 64 bytes) | 200 `{ id, walletAddress, isArbiter }` and cookie | 400, 401 `CHALLENGE_INVALID`, 401 `SIGNATURE_INVALID` |
| `POST /api/auth/logout` | Public: without a session it does nothing | none | 204, cookie removed | — |
| `GET /api/me` | Session | — | 200 `{ id, walletAddress, isArbiter }` | 401 `UNAUTHENTICATED` |

**Message** (signed as it is; the wallet adds its prefix, CV-12):

```text
localhost:3000 wants you to sign in with your Stellar account:
G…

Signing proves that this wallet is yours. It moves no funds.

Network: testnet
Nonce: <32 hex>
Issued At: <ISO 8601>
Expiration Time: <ISO 8601>
```

**Cookie**: `p2p_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, 7 days, `Secure` when the app URL is `https`.

**Server helpers** (`@/lib/auth/session`): `requireSession(request)`, `requireArbiter(request)` (403 `ARBITER_ONLY`),
`getPageSession()` for pages and layouts.

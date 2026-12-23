# Data model: Identity and wallet with Cavos (F-01)

No migration: `User`, `AuthChallenge` and `Session` exist since F-09 (`docs/engineering/data-model.md`).

| Entity | Written by | Rules |
| --- | --- | --- |
| `AuthChallenge` | `POST /api/auth/challenge` | At most 5 open per address. Creating one deletes the expired ones of every address |
| `AuthChallenge.consumedAt` | `POST /api/auth/verify` | Set once, only while null and not expired |
| `User` | `POST /api/auth/verify` | Upsert by `walletAddress`, in the same transaction |
| `Session` | `POST /api/auth/verify` | 7 days. A session already in the cookie is revoked |
| `Session.revokedAt` | `POST /api/auth/logout` | Set once |

**Session states**: active → expired (`expiresAt`) or revoked (`revokedAt`). Only active gives access.

**Wallet readiness** (not stored): `{ exists, xlm, hasTrustline, usdc }`. Ready = exists, `xlm ≥ 5` and trustline.

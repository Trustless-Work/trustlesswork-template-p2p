# Data model: Offers (F-02)

No migration: `Offer` and `OfferPaymentMethod` exist since F-09 (`docs/engineering/data-model.md` §5).

| Field | Rule |
| --- | --- |
| `authorId` | From the session |
| `assetCode`, `assetIssuer` | From the environment, never from the request |
| `price` | > 0, 6 decimals |
| `minAmount`, `maxAmount`, `totalAmount` | 0 < min ≤ max ≤ total, 7 decimals |
| `availableAmount` | Starts as `totalAmount`. Only `reserveLiquidity` lowers it |
| `paymentWindowMinutes` | 15, 30 or 60 |
| `status` | `ACTIVE` → `WITHDRAWN`, once |

**Situation** (calculated, not stored): `WITHDRAWN` · `SOLD_OUT` when available < min · `ACTIVE`.

**Locks**: publishing and archiving lock the payment accounts first, in order of id. Reserving and withdrawing lock the offer
with their own `UPDATE`.

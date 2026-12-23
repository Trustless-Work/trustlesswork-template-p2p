# Data model: Profile and payment accounts (F-11)

No migration: `User.displayName` and `PaymentAccount` exist since F-09 (`docs/engineering/data-model.md`).

| Field | Rules |
| --- | --- |
| `User.displayName` | Null, or 2–40 characters, trimmed, no control or invisible characters |
| `PaymentAccount.methodCode`, `fiatCurrency` | From the catalog. Never change |
| `PaymentAccount.label` | 1–40 characters, same rules as the name |
| `PaymentAccount.detailsCiphertext` | JSON of the method's fields, encrypted for `PaymentAccount`, `detailsCiphertext`, user id |
| `PaymentAccount.archivedAt` | Set once |

**States**: active → archived, if no active offer uses it. An archived account is invisible to every endpoint.

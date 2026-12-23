# Research: Profile and payment accounts (F-11)

| Topic | Decision | Why | Rejected |
| --- | --- | --- | --- |
| Where the catalog lives | `src/domain/payment-method.ts`: data and pure functions | Offers and orders use it too, and `domain/` is what both sides share | A table: it is a closed list (`OD-B08`), and a row cannot carry validation |
| Zod | A schema in `src/lib/schemas/` calls the catalog | `domain/` imports only `types/`; form and endpoint must not differ | One schema per method: adding one would change several files |
| Binding of the ciphertext | Table, field and **user** | It is the rule of data-model §4, and creating needs no id beforehand | Account id: a second write, or ids made by hand |
| Reading full details | `GET /api/payment-accounts/[id]`, `no-store`, not kept in the browser cache | People correct one digit; typing everything again causes mistakes | Details in the list; never showing them |
| Archive | One conditional update: own, not archived, no active offer | The database decides, not a previous read | Read, then write |
| Archive against publishing at the same time | F-02 must lock the account row while it publishes | The insert of the offer does not see an archive that has not finished. Written in data-model §4 | A lock here alone: it does not help |
| Actor of the audit entry | `actorId` with `actorRole` null | Outside an order there is no buyer or seller. The columns already allow it | Another role in the enum: a migration for nothing |
| Balances | The query of F-01 (Horizon from the browser), moved out of `features/auth` | The same data and the same cache; features cannot import each other | A second reader |
| Sign out | A public view of `features/auth` that the route places in the profile | The shell owns the session of the page | Two copies of the sign-out |
| Archive confirmation | In the row itself | One sentence and two buttons; a dialog is a new pattern | Dialog |

**Format checks** (2026-12-23): IBAN, ISO 13616: country, two control digits, modulo 97; only countries of the SEPA scheme.
US routing number: nine digits, weights 3-7-1, sum divisible by 10. Pix key: CPF or CNPJ digits, phone in `+55`, email or random key.
SINPE Móvil: Costa Rican mobile number, eight digits that start with 5 to 8, without the country code.
None of them proves that the account exists or who owns it.

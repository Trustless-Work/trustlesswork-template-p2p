# Research: Offers (F-02)

Facts re-checked on 2026-12-23 in the installed packages and in `docs/platforms/`.

| Topic | Decision | Why | Discarded |
| --- | --- | --- | --- |
| Oversell | One `UPDATE … WHERE status = 'ACTIVE' AND available >= amount` | PostgreSQL checks the row again after waiting for its lock, so two orders cannot both pass. The `offer_liquidity_valid` constraint is a second barrier | Read, then write |
| Archive and publish at once | **Both** lock the account first (`SELECT … FOR UPDATE`) and check in a later statement | In READ COMMITTED, each statement has its own snapshot. An archive `UPDATE` that waited for the lock still uses the old one and does not see the new offer. `data-model.md` §4 asked only the publish side to lock: that is not enough | Serializable transactions: they need retries |
| Pages | Cursor = id of the last offer, `ORDER BY id DESC` | Ids are UUID v7, ordered by time, and unique. It stays valid when that offer is withdrawn | Offset; a cursor of date and id |
| Available ≥ minimum | Prisma field reference, `db.offer.fields.minAmount` | Compares two columns without raw SQL | A stored flag that can go out of date |
| Same rules in both sides | One Zod schema in `src/lib/schemas/`, over `src/domain/offer.ts` | Pattern of F-11 | — |
| Filters in the address | `useSearchParams` and `window.history.replaceState` | Next.js 16 connects them to the router, without asking the server for the page (`linking-and-navigating.md`) | `router.replace`: renders the page again in the server; a new library |
| Protocol fee | Constant `0.3` in `src/domain/money.ts` | TW-FEE-1. The API gives no endpoint for it | A variable: nobody can choose it |
| Platform fee | `PLATFORM_FEE_PERCENT`, now required, 0 to 99 with 2 decimals | `OD-B13`, TW-FEE-4. A missing fee must not become zero in silence | Default value |
| Payment accounts in the form | Move the list query of the profile to `src/hooks/` | Two features use it and share its cache; a feature cannot import another | Copy it |
| Selectors | Existing menu for the filters, `ChoiceGroup` for the rest | No new dependency | A `Select` component |

Cavos: nothing is signed here. The balance uses `useWalletReadiness` (F-01).

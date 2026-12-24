# Implementation Plan: Orders and state machine (F-03)

**Branch**: `007-orders` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/007-orders/spec.md`

## Summary

`src/domain/order-state-machine.ts` holds the table and its guards. `src/server/order-transitions.ts` is the only file that writes
states. Orders come from offers in one transaction with the liquidity. Two pages, one dialog. Tracks epic #38 and sub-issues
#39–#44.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22.18. **Primary Dependencies**: none new.
**Storage**: PostgreSQL, one additive migration. **Testing**: Vitest, `*.db.test.ts` for the API and races, real browser by hand.
**Constraints**: no JavaScript floats for money; no payment detail in an answer; tokens of the style guide only.
**Scale/Scope**: 2 pages, 1 dialog, 3 endpoints, 6 sub-issues.

No `NEEDS CLARIFICATION`. Decisions are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass |
| II. Simplicity | Pass: no new dependency. `moveOrder` has no caller until F-04, but the epic asks to prove it now |
| III. Verified | Pass: each rule has a test that fails without it, races included |
| IV. Surgical | Pass: outside this feature, only parts that two features now share, and docs |
| V. Secure and reproducible | Pass: parties from the session and the offer; the same 404 for foreign orders |
| VI. Business rules | Pass: §5, BR-01–BR-16, `OD-B02`, `OD-B06`, `OD-B08`–`OD-B10`, `OD-B12`, `OD-B13` |
| VII. Custody integrity | Pass: an on-chain step needs its confirmed transaction |

Re-checked after design: no violations.

## Project Structure

```text
prisma/migrations/*_order_idempotency_key/
eslint.config.mjs                            # only one file writes order states
src/domain/order-state-machine.ts            # table, guards, actions of a person
src/domain/money.ts                          # + fiat to asset
src/server/order-transitions.ts              # insertOrder, moveOrder
src/server/orders.ts                         # create, list, read
src/lib/schemas/{new-order,order-filters}.schema.ts
src/app/api/offers/[id]/orders/route.ts  src/app/api/orders/{route,[id]/route}.ts
src/components/ui/dialog.tsx                 # style guide §5.12
src/features/orders/{schemas,services,hooks,utils,ui,views}/
src/app/(wallet)/(app)/(sections)/{market,orders,orders/[id]}/

# Moved out of features/offers, now shared
src/components/shared/{filter-menu,load-more,load-error,figures}.tsx
src/helpers/{trade-text,query,decimal}.helper.ts
```

## Complexity Tracking

No constitution violations.

# Implementation Plan: Offers (F-02)

**Branch**: `006-offers` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/006-offers/spec.md`

## Summary

`src/domain/offer.ts` holds every rule. One schema applies them in the form and in the API. The server locks accounts when it
publishes and lowers liquidity with one conditional `UPDATE`. Three screens: market, publish, my offers. Tracks epic #32 and
sub-issues #33–#37.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22.18. **Primary Dependencies**: none new.
**Storage**: PostgreSQL, models of F-09, no migration. **Testing**: Vitest, `*.db.test.ts` for the API, real browser by hand.
**Constraints**: no JavaScript floats for money; no payment detail in an answer; tokens of the style guide only.
**Scale/Scope**: 3 pages, 5 endpoints, 5 sub-issues.

No `NEEDS CLARIFICATION`. Decisions are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass |
| II. Simplicity | Pass: no new dependency, no migration. `reserveLiquidity` has no caller until F-03, but the epic asks to prove it now |
| III. Verified | Pass: each rule has a test that fails without it, races included |
| IV. Surgical | Pass: outside this feature, only the archive lock, the shared account list and docs |
| V. Secure and reproducible | Pass: author from the session; one variable that was already documented becomes required |
| VI. Business rules | Pass: §2, §3, §4.1, BR-07, BR-08, `OD-B02`, `OD-B06`, `OD-B08`–`OD-B10`, `OD-B12`, `OD-B13` |
| VII. Custody integrity | Pass: publishing moves no funds |

Re-checked after design: no violations.

## Project Structure

```text
src/domain/offer.ts                          # rules, situation, who can take an offer
src/domain/money.ts                          # + compareAmounts, protocol fee
src/lib/schemas/offer.schema.ts              # shared by form and endpoint
src/lib/schemas/market-filters.schema.ts     # shared by the address and the endpoint
src/lib/api/parse-query.ts
src/server/offers.ts                         # publish, list, read, withdraw, reserve
src/server/payment-accounts.ts               # archive locks first
src/app/api/offers/{route,mine/route,[id]/route,[id]/withdraw/route}.ts
src/components/ui/{checkbox,chip,table}.tsx   # checkbox and chip are in the style guide
src/features/offers/{schemas,services,hooks,utils,ui,views}/
src/app/(wallet)/(app)/(sections)/{market,offers,offers/new}/page.tsx

# Moved out of features/profile, now shared
src/hooks/use-payment-accounts.ts  src/lib/schemas/payment-account-list.schema.ts
```

## Complexity Tracking

No constitution violations.

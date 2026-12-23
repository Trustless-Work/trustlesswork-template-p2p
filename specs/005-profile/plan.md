# Implementation Plan: Profile and payment accounts (F-11)

**Branch**: `005-profile` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/005-profile/spec.md`

## Summary

A catalog in `src/domain/` says which payment methods exist. The API stores accounts encrypted, only for their owner. The
profile page puts together name, wallet, accounts and sign-out. Tracks epic #28 and sub-issues #29–#31.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22.18. **Primary Dependencies**: none new.
**Storage**: PostgreSQL, models of F-09, no migration. **Testing**: Vitest, `*.db.test.ts` for the API, real browser by hand.
**Constraints**: bank details never in logs, audit entries or lists; tokens of the style guide only.
**Scale/Scope**: 1 page, 5 new endpoints and 1 extended, 5 methods, 3 sub-issues.

No `NEEDS CLARIFICATION`. Decisions are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass |
| II. Simplicity | Pass: no new dependency, no dialog, no restore, no generic form engine beyond the catalog |
| III. Verified | Pass: each rule has a test that fails without it |
| IV. Surgical | Pass: outside this feature, only the wallet reader that two features now share, the audit actor and docs |
| V. Secure and reproducible | Pass: encrypted, owner only, no new variable |
| VI. Business rules | Pass: BR-07 (orders keep their copy), `OD-B08`, `OD-B15` |
| VII. Custody integrity | Pass: nothing of the escrow changes |

Re-checked after design: no violations.

## Project Structure

```text
src/domain/payment-method.ts                 # catalog, validation, masked value
src/lib/schemas/{display-name,payment-account,horizon}.schema.ts  # shared by form and endpoint
src/server/payment-accounts.ts               # list, create, read, update, archive
src/app/api/me/route.ts                      # + PATCH
src/app/api/payment-accounts/route.ts  [id]/route.ts  [id]/archive/route.ts
src/components/ui/choice-option.tsx          # pending component of the style guide §5.3
src/features/profile/{schemas,services,hooks,ui,views}/
src/features/auth/views/sign-out-view.tsx    # uses the sign-out of the shell
src/app/(wallet)/(app)/(sections)/profile/page.tsx

# Moved out of features/auth, now shared
src/types/wallet-readiness.ts  src/hooks/use-wallet-readiness.ts  src/hooks/testing/wallet.ts
src/lib/stellar-network.ts  src/helpers/{wallet-readiness,wallet-error}.helper.ts
```

## Complexity Tracking

No constitution violations.

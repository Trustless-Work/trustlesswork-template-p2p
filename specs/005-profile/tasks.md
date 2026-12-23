# Tasks: Profile and payment accounts (F-11)

**Input**: `specs/005-profile/` (plan, spec, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III).

## Phase 1: Foundational

- [x] T001 `src/domain/payment-method.ts` with tests: codes, currencies, fields, control numbers, masked value (#29, FR-001, FR-002)
- [x] T002 Move the wallet reader and its texts out of `features/auth`; same tests, no change of behavior (#31, FR-012)
- [x] T003 [P] Audit entries for a user without an order role, with a test (#30, FR-010)

## Phase 2: User Stories 1 and 2 — payment accounts (P1)

- [x] T004 [US1] Shared schemas in `src/lib/schemas/` with tests (#29, #30, FR-002, FR-011)
- [x] T005 [US2] `src/server/payment-accounts.ts` and endpoints of `contracts/profile-api.md`, with `*.db.test.ts`: owner only, encrypted, archive rules, audit (#30, FR-004–FR-010)
- [x] T006 [US1] Style guide and `choice-option.tsx`; services and hooks with tests (#31, FR-004)
- [x] T007 [US1] Card, form and row: add, edit, archive, with tests (#31, FR-004, FR-006, FR-008, FR-015)

## Phase 3: User Story 3 — basic data (P2)

- [x] T008 [US3] `PATCH /api/me` and name form, with tests (#31, FR-011)
- [x] T009 [US3] Wallet card: address, balances, passkey, with tests (#31, FR-012–FR-014)
- [x] T010 [US3] Sign-out view and `/profile` page (#31, FR-014)

## Phase 4: Polish

- [x] T011 README, setup guide (add a method), architecture, data model, style guide (FR-003)
- [x] T012 Review against `.cursor/rules/`, security, accessibility and React guidelines (SC-004)
- [x] T013 Run `quickstart.md` (SC-001–SC-004)

# Tasks: Identity and wallet with Cavos (F-01)

**Input**: `specs/004-identity/` (plan, spec, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III).

## Phase 1: Setup

- [x] T001 Add `@cavos/kit` and `@stellar/stellar-sdk`; register Cavos, arbiter and escrow asset variables in `src/lib/env/`, `.env.example`, CI and `vitest.config.ts`, with tests (#22, FR-004)
- [x] T002 `src/lib/csp.ts` and `next.config.ts`, with tests (#22, FR-003)
- [x] T003 `src/providers/wallet-provider.tsx`, `src/hooks/use-wallet.ts`, mounted in `(wallet)/layout.tsx`; test that the landing does not reach it (#22, FR-002)

## Phase 2: Foundational

- [x] T004 [P] `src/helpers/return-path.helper.ts` and `stellar.helper.ts` with tests (#25, FR-012)
- [x] T005 [P] Style guide: menu, notice, app shell; then `dropdown-menu`, `notice`, `skeleton`, `no-data`; `pending-section`; move `copy-button`, `external-link` and `text-link` to shared (#27)

## Phase 3: User Story 2 — only the owner gets the session (P1)

- [x] T006 [US2] `src/lib/auth/wallet-signature.ts` with tests (#24, FR-008)
- [x] T007 [US2] `src/lib/auth/challenge.ts` and `session.ts` with `*.db.test.ts`: single use, race, expiry, limit, revocation (#24, #25, FR-007, FR-008, FR-010)
- [x] T008 [US2] `src/lib/api/same-origin.ts`, `parse-body.ts` with tests (#25, FR-011)
- [x] T009 [US2] Endpoints of `contracts/auth-api.md` with tests, and `src/app/api/access.test.ts` (#24, #25, FR-009, FR-011, FR-013)
- [x] T010 [US2] `src/proxy.ts` and `(app)/layout.tsx`, `requireArbiter` (#25, FR-011, FR-012, FR-014)

## Phase 4: User Story 1 — sign in (P1)

- [x] T011 [US1] Services, schemas and wallet messages in `src/features/auth/` with tests (#23, FR-006)
- [x] T012 [US1] `use-sign-in`, `use-email-code` with tests (#23, FR-005, FR-006)
- [x] T013 [US1] `sign-in-view` used by `/login` and `/signup`; remove the two old forms (#23, FR-005)

## Phase 5: User Story 3 — prepare the wallet (P1)

- [x] T014 [US3] Readiness service and hook with tests (#26, FR-015)
- [x] T015 [US3] `use-onboarding`, steps, `onboarding-view`, restore notice, with tests (#26, FR-015, FR-016)

## Phase 6: User Story 4 — move around (P2)

- [x] T016 [US4] `app-shell-view`: header, navigation, account menu, banner, guard, with tests (#27, #25, FR-013, FR-017, FR-018)
- [x] T017 [US4] Wallet gate and the six sections; `/arbiter` 404 for others (#27, FR-014, FR-017)

## Phase 7: Trial and polish

- [ ] T018 *(sign-in, funding, trustline and sign-out done in Opera with GitHub; pending: escrow signature, fixture, Google, email, Safari, Firefox)* Trial with a real wallet in Chrome, Safari and Firefox; results in docs; fixture; delete its code (#21, FR-001, SC-006)
- [x] T019 Landing, README and docs (FR-019)
- [x] T020 Review against `.cursor/rules/`, security, accessibility and React guidelines (SC-005)
- [ ] T021 Run `quickstart.md` completely (SC-001–SC-006)

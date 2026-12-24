# Tasks: Offers (F-02)

**Input**: `specs/006-offers/` (plan, spec, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III).

## Phase 1: Foundational

- [x] T001 `src/domain/offer.ts` and `money.ts` with tests: limits, window, methods, accounts, who can take an offer, situation (#33, FR-001–FR-007)
- [x] T002 [P] `PLATFORM_FEE_PERCENT` in the environment, with tests, CI and examples (#35, FR-016)
- [x] T003 [P] Share the list of payment accounts; same tests, no change of behavior (#35)

## Phase 2: API

- [x] T004 Shared schemas with tests (#34, #35, FR-015)
- [x] T005 [US1] Publish and lock accounts; archive locks too, with race tests (#34, FR-009, FR-010, FR-014)
- [x] T006 [US2] Market and one offer, with filters and pages (#34, FR-011, FR-012)
- [x] T007 [US3] Mine and withdraw (#34, FR-007, FR-013)
- [x] T008 `reserveLiquidity` with simultaneous reservations (epic #32, FR-006, FR-008)

## Phase 3: Screens

- [x] T009 Style guide; checkbox, chip and table; service and hooks (FR-019)
- [x] T010 [US1] Publish form, with tests (#35, FR-015, FR-016)
- [x] T011 [US2] Market, with tests (#36, FR-017)
- [x] T012 [US3] My offers, with tests (#37, FR-018)

## Phase 4: Polish

- [x] T013 README, setup guide, landing text, architecture, data model, rules
- [x] T014 Review against `.cursor/rules/`, security, accessibility and React guidelines (SC-003, SC-004)
- [x] T015 Run `quickstart.md` (SC-001–SC-004)

# Tasks: Orders and state machine (F-03)

**Input**: `specs/007-orders/` (plan, spec, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III).

## Phase 1: Foundational

- [x] T001 `src/domain/order-state-machine.ts` with tests read from the documents: every pair, actor, deadline, declaration and settling cancellation (#39, FR-001–FR-005, FR-012)
- [x] T002 [P] Fiat to asset in `src/domain/money.ts`, with tests (#42)
- [x] T003 Migration and docs of `Order.idempotencyKey` (#41, FR-016)
- [x] T004 `moveOrder` with tests of races, repetition, rollback, liquidity and deadlines (#40, FR-006–FR-009, FR-011, FR-012)
- [x] T005 ESLint rule for the only writer, with a test (#40, FR-010)

## Phase 2: API

- [x] T006 [US1] Create orders, with tests of both kinds, races, repetition and every refusal (#41, FR-013–FR-017, FR-019)
- [x] T007 [US2] [US3] Read and list orders, with tests of access, filters, pages and privacy (#43, FR-020–FR-023)

## Phase 3: Screens

- [x] T008 Style guide; dialog, status chip; share parts of the offers feature (FR-025, FR-026)
- [x] T009 [US1] Accept dialog in the market, with tests (#42, FR-018, FR-019)
- [x] T010 [US3] Order list, with tests (#43, FR-023)
- [x] T011 [US2] Order room, with tests of the six states for both roles (#44, FR-021, FR-024)

## Phase 4: Polish

- [x] T012 README, landing text, architecture, data model, app flow
- [x] T013 Review against `.cursor/rules/`, security, accessibility and React guidelines (SC-004, SC-005)
- [x] T014 Run `quickstart.md` (SC-001–SC-005)

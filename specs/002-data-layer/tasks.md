# Tasks: Data Layer and Traceability (F-09)

**Input**: `specs/002-data-layer/` (plan, spec, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III). `*.test.ts` without services, `*.db.test.ts` on PostgreSQL.

## Phase 1: Setup

- [x] T001 Install Prisma `~7.10.1` packages in `package.json`; allow their build scripts in `pnpm-workspace.yaml` (#10, FR-003)
- [x] T002 Ignore `src/generated/` in `.gitignore`, `.prettierignore` and `eslint.config.mjs` (#10)

## Phase 2: Foundational

- [x] T003 Tests for `DATABASE_URL` and `DATA_ENCRYPTION_KEY` in `src/lib/env/env.test.ts` (#10, #14, FR-015)
- [x] T004 Register both in `src/lib/env/`, add `tooling-env-schema.ts` with its test, and set values in `vitest.config.ts` (#10, #14, FR-015)

## Phase 3: User Story 1 — a working database (P1)

**Goal**: two commands create the documented model. **Independent test**: run them on an empty database.

- [x] T005 [US1] Add `prisma.config.ts` and the scripts `postinstall`, `db:migrate`, `db:deploy`, `db:studio` in `package.json` (#10, FR-003)
- [x] T006 [US1] Create `prisma/schema.prisma` and the first migration in `prisma/migrations/`, with the SQL of data-model §6 and the `TRUNCATE` triggers (#11, FR-004–FR-008)
- [x] T007 [US1] Add the client in `src/lib/db/index.ts` with its test (#10, FR-002)
- [x] T008 [US1] Verify `compose.yaml`: health, persistence, `127.0.0.1`, values equal to `.env.example`; correct what fails (#9, FR-001)

## Phase 4: User Story 2 — records nobody can alter (P1)

**Goal**: the database rejects every forbidden operation. **Independent test**: `pnpm test:db`.

- [x] T009 [US2] Add `vitest.db.config.ts`, the `test:db` script and `src/lib/db/testing/` (fresh `p2p_test`, local hosts only, test records) (#12, FR-009)
- [x] T010 [P] [US2] Tests in `src/lib/db/schema.db.test.ts`: 17 tables, no drift, no escrow data, vocabulary equal to `src/domain` (#11, FR-004, FR-005)
- [x] T011 [P] [US2] Tests in `src/lib/db/guarantees.db.test.ts`, one per protection (#12, FR-006–FR-008)
- [x] T012 [US2] Add PostgreSQL and `pnpm test:db` to `.github/workflows/ci.yml` (#12, FR-009)

## Phase 5: User Story 3 — every request can be reconstructed (P2)

**Goal**: one id links response, logs and audit. **Independent test**: a rejected request.

- [x] T013 [P] [US3] `src/lib/redact.ts` and `src/lib/logger.ts` with their tests (#13, FR-010, FR-013)
- [x] T014 [P] [US3] `src/lib/db/actor-role.ts` with its test (#13, FR-011)
- [x] T015 [US3] `src/lib/api/` (`api-error.ts`, `audit-log.ts`, `with-request.ts`) with unit tests (#13, FR-010–FR-013)
- [x] T016 [US3] Test in `src/lib/api/with-request.db.test.ts` that a rejected action leaves its row with the same id as the logs (#13, SC-003, SC-004)

## Phase 6: User Story 4 — personal data unreadable at rest (P2)

**Goal**: only the right key and owner recover a value. **Independent test**: `src/lib/encryption.test.ts`.

- [x] T017 [P] [US4] `src/lib/encryption.ts` with its test (#14, FR-014)

## Phase 7: Polish

- [x] T018 Update `docs/engineering/data-model.md`, `docs/engineering/architecture.md`, `docs/guides/setup.md`, `docs/product/decisions.md`, `README.md`, `AGENTS.md`, `.env.example` and the rules `ENV`, `TESTS`, `BFF_SECURITY` (all)
- [x] T019 Review the diff against `.cursor/rules/` and for security; confirm FR-016
- [x] T020 Run `quickstart.md` completely, inside and outside Docker

## Phase 8: User Story 5 — exact amounts and fees (P2)

**Goal**: one place calculates money. **Independent test**: `src/domain/money.test.ts`.

- [x] T021 [US5] Tests in `src/domain/money.test.ts`: the BR-02 example, smallest unit, long decimals, invalid input (#15, FR-017, FR-018)
- [x] T022 [US5] Add `src/domain/money.ts` (#15, FR-017, FR-018)
- [x] T023 [US5] Document the rounding in `docs/engineering/escrow-integration.md` §4, `docs/engineering/data-model.md` §4, `docs/platforms/trustless-work.md` §9 and `docs/product/decisions.md` (#15)

Added after phase 7: #15 was missed in the first delivery.

## Dependencies & Execution Order

- T001 → T002 → T003 → T004 → T005 → T006 → T007 → stories.
- US2 and the T016 test need US1. T013, T014 and US4 only need phase 2.
- T015 needs T007, T013 and T014. T012 needs T009.

## Parallel Example

T010, T011, T013, T014 and T017 touch different files.

## Implementation Strategy

MVP: phases 1–4 (a database whose guarantees are proven). Then US3, then US4.

## Traceability

| Requirement | Tasks |
| --- | --- |
| FR-001 | T008, T020 |
| FR-002 | T007, T020 |
| FR-003 | T001, T005, T020 |
| FR-004, FR-005 | T006, T010 |
| FR-006, FR-007, FR-008 | T006, T011 |
| FR-009 | T009, T011, T012, T020 |
| FR-010, FR-011, FR-012 | T013, T014, T015, T016 |
| FR-013 | T013, T015, T016 |
| FR-014 | T017 |
| FR-015 | T003, T004, T020 |
| FR-016 | T019 |
| FR-017, FR-018, SC-007 | T021, T022, T023 |
| SC-006 | T020 |

# Tasks: Project Foundation (F-00)

**Input**: `specs/001-project-foundation/` (plan, spec, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III). Co-located `*.test.ts(x)`.

## Phase 1: Setup

- [x] T001 Capture the baseline of `/`, `/login`, `/signup` (light/dark, mobile/desktop) before any move (FR-002)
- [x] T002 Install runtime and dev dependencies and set `packageManager` in `package.json`; delete `package-lock.json` (#3, #4, #5, #7)

## Phase 2: Foundational

- [x] T003 Move `app/`, `components/`, `lib/` to `src/` with `git mv` per `plan.md` and fix imports; delete the root copies (#2, FR-001)
- [x] T004 Update `tsconfig.json`, `components.json`, `.prettierrc` to `src/` (#2)
- [x] T005 Add `vitest.config.ts` and the `test` and `test:watch` scripts in `package.json` (#3, FR-003)

**Checkpoint**: lint, typecheck and build pass from `src/`

## Phase 3: User Story 1 — same experience, modular layout (P1)

**Goal**: identical screens from the new layout. **Independent test**: compare with T001.

- [x] T006 [US1] Compare the three routes with the baseline: pixels, links, title, icon and console errors (FR-002, SC-001)
- [x] T007 [US1] Confirm that `pnpm dlx shadcn@latest add` writes to `src/components/ui/` (#2)
- [x] T008 [P] [US1] Update paths in `docs/design/brandbook.md`, `docs/design/ui-style-guide.md`, `docs/engineering/architecture.md`, `README.md` and `AGENTS.md` §9 (#2)

## Phase 4: User Story 2 — automated verification (P1)

**Goal**: one command and CI block regressions. **Independent test**: a failing assertion exits non-zero.

- [x] T009 [US2] Add `.github/workflows/ci.yml`: lint, typecheck, test, build; pinned SHAs, `contents: read`, placeholder env (#7, FR-007)
- [x] T010 [P] [US2] Close `TODO(TEST_RUNNER)` in `.specify/memory/constitution.md`; update commands in `AGENTS.md` §1 and §4 and the status in `.cursor/rules/TESTS.mdc` (#3)
- [x] T011 [US2] Prove that a failing test exits non-zero and that the suite takes < 10 s (SC-002)

## Phase 5: User Story 3 — configuration, vocabulary, client foundation (P2)

**Goal**: fail-fast configuration and shared primitives. **Independent test**: invalid value stops build and start.

- [x] T012 [P] [US3] Tests for the registry in `src/lib/env/env.test.ts` and for the lint rules in `eslint.config.test.ts` (#4)
- [x] T013 [US3] Build `src/lib/env/`, import it from `next.config.ts`, add the `process.env` rule to `eslint.config.mjs`, update `.env.example` (#4, FR-004)
- [x] T014 [P] [US3] Tests for primitives and vocabulary in `src/types/primitives.test.ts`, `src/domain/order.test.ts` (#6)
- [x] T015 [US3] Add `src/types/primitives.ts`, `src/domain/order.ts`, `src/domain/offer.ts` and the `src/domain/` import rule in `eslint.config.mjs` (#6, FR-006)
- [x] T016 [P] [US3] Tests for `src/lib/http.ts` (including a service that rejects a malformed response with Zod) and `src/lib/query-client.ts` (#5)
- [x] T017 [US3] Add `src/lib/http.ts`, `src/lib/query-client.ts`, `src/providers/query-provider.tsx`, `src/app/(wallet)/layout.tsx` (#5, FR-005)
- [x] T018 [US3] Add `src/components/ui/form.tsx` with its test and `src/components/ui/sonner.tsx` in the project style (#5)
- [x] T019 [P] [US3] Update `ENV.mdc`, `DATA_FETCHING.mdc`, `SHARED_TYPES.mdc` in `.cursor/rules/`, `docs/guides/setup.md` and `docs/design/ui-style-guide.md` §11 (#4, #5, #6)

## Phase 6: Polish

- [x] T020 Run `quickstart.md`, including a clean install, and repeat T006 on the final build

## Dependencies & Execution Order

- T001 → T002 → T003 → T004 → T005 → stories.
- US1 is verified first and again at the end (T020). US2 and US3 are independent; CI needs T013 for its env values.
- In US3: T012 → T013, T014 → T015, T016 → T017 → T018.

## Parallel Example

T012, T014 and T016 touch different files; so do T008, T010 and T019.

## Implementation Strategy

MVP: phases 1–3 (the move, verified). Then US2, then US3.

## Traceability

| Requirement | Tasks |
| --- | --- |
| FR-001 | T003, T004, T015 |
| FR-002 | T001, T006, T020 |
| FR-003 | T005, T010, T011 |
| FR-004 | T012, T013 |
| FR-005 | T016, T017, T018 |
| FR-006 | T014, T015 |
| FR-007 | T009 |
| FR-008 | No task: excluded scope; T006 confirms no new screen |

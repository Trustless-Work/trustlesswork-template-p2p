# Tasks: Landing and Get Started (F-08)

**Input**: `specs/003-landing/` (plan, spec, research, quickstart)

**Tests**: required (Constitution III).

## Phase 1: Foundational

- [x] T001 Add the landing section pattern to `docs/design/ui-style-guide.md`, then `src/components/ui/card.tsx` as it specifies (#18, FR-010)

## Phase 2: User Story 1 — understand the template (P1)

- [x] T002 [US1] `src/features/landing/links.ts` with `links.test.ts`: linked documents and anchors exist (#17, FR-003, FR-004, FR-006, FR-014)
- [x] T003 [US1] `src/features/landing/content.ts` (#17, FR-001, FR-002, FR-005)
- [x] T004 [US1] `ui/` and `views/landing-view.tsx` with its test: order of the parts, headings, one primary action, notices, every link from the links file (#17, #18, FR-001–FR-007, FR-013)
- [x] T005 [US1] Compose it in `src/app/page.tsx` (#18, FR-009)

## Phase 3: User Story 2 — run it (P1)

- [x] T006 [US2] `ui/copy-button.tsx` with its test: success, failure, announcement (#18, FR-008)
- [x] T007 [US2] Same commands in `README.md`, with a test that compares them (#17, FR-008)

## Phase 4: User Story 3 — share it and use it anywhere (P2)

- [x] T008 [US3] Metadata in `src/app/layout.tsx`, `src/app/page.tsx` and `src/app/(wallet)/layout.tsx`, `robots.ts`, `sitemap.ts`, preview image, with `src/app/metadata.test.ts` (#19, FR-011, FR-012)
- [x] T009 [US3] `vitest.links.config.ts`, `links.external.test.ts`, script `test:links` and `.github/workflows/links.yml` (#19, FR-014, SC-005)

## Phase 5: Polish

- [x] T010 Update `docs/product/app-flow.md`, `docs/engineering/architecture.md`, `docs/guides/setup.md`, `README.md`, `AGENTS.md`
- [x] T011 Review the diff against `.cursor/rules/`, accessibility and React guidelines
- [x] T012 Run `quickstart.md` completely (SC-001–SC-005)

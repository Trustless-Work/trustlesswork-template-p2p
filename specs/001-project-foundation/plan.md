# Implementation Plan: Project Foundation (F-00)

**Branch**: `001-project-foundation` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-project-foundation/spec.md`

## Summary

Move the application to `src/`, add Vitest, a validated environment registry, the client data and
form foundation, the canonical vocabulary and CI. No visible change on `/`, `/login`, `/signup`.
Tracks epic #1 and sub-issues #2–#7.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22.18

**Primary Dependencies**: Next.js 16.5 (App Router), React 19.3, Tailwind CSS v4, shadcn/ui (Base UI);
new: `@t3-oss/env-nextjs`, `zod`, `@tanstack/react-query`, `react-hook-form`, `@hookform/resolvers`,
`sonner`, `server-only`

**Storage**: N/A (F-09)

**Testing**: Vitest (`OD-T06`), Testing Library with happy-dom for the form primitives only

**Target Platform**: Node.js server and evergreen browsers

**Project Type**: Next.js web application

**Performance Goals**: test suite < 10 s (SC-002)

**Constraints**: zero visual change (FR-002); builds without real secrets; no custody provider mounted

**Scale/Scope**: 3 routes, 6 sub-issues

No `NEEDS CLARIFICATION`. `RD-02`, `OD-T06` and `OD-T07` are resolved. Trustless Work and Cavos facts are not
used by this feature, so none needed re-checking; Next.js facts are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass: spec → plan → tasks before any code |
| II. Simplicity | Pass: only files with a present consumer or an explicit issue requirement |
| III. Verified | Pass: Gate 3 becomes active here |
| IV. Surgical | Pass: files move with `git mv`; content changes only where paths require it |
| V. Secure and reproducible | Pass: single lockfile, server-only registry, pinned actions |
| VI. Business rules | Pass: vocabulary is compared with business-context §5 by a test; no `BR-xx` owned |
| VII. Custody integrity | N/A: no transition, guard or escrow code |

Re-checked after design: no violations.

## Project Structure

### Documentation (this feature)

```text
specs/001-project-foundation/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md  tasks.md
├── contracts/foundation-modules.md
└── checklists/requirements.md
```

### Source Code (repository root)

```text
src/
├── app/
│   ├── layout.tsx  page.tsx  globals.css
│   └── (wallet)/
│       ├── layout.tsx              # QueryProvider + Toaster (CavosProvider joins in F-01)
│       └── (auth)/login, signup    # URLs unchanged
├── components/ui/                  # existing primitives + form, sonner
├── components/shared/logo.tsx
├── features/auth/ui/               # login-form, signup-form
├── providers/                      # theme-provider, query-provider
├── domain/                         # order.ts, offer.ts
├── types/                          # primitives.ts, index.ts
└── lib/
    ├── env/                        # registry (@/lib/env, @/lib/env/server)
    ├── http.ts  query-client.ts  utils.ts
.github/workflows/ci.yml
vitest.config.ts
```

**Structure Decision**: target of `docs/engineering/architecture.md` §4, limited to folders that
hold a file today. `hooks/`, `helpers/` and `server/` appear with their first file.

## Complexity Tracking

No constitution violations.

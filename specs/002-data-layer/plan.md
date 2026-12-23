# Implementation Plan: Data Layer and Traceability (F-09)

**Branch**: `002-data-layer` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-data-layer/spec.md`

## Summary

Create the PostgreSQL schema with its guarantees, one server-only client, database tests, a request wrapper that
logs and audits, and field encryption. No route, screen or business query. Tracks epic #8 and sub-issues #9–#15. Money (#15) is a pure module in `src/domain/money.ts`.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22.18

**Primary Dependencies**: Next.js 16.5; new: `prisma`, `@prisma/client`, `@prisma/adapter-pg` (all `~7.10.1`)

**Storage**: PostgreSQL 17 (`OD-T02`)

**Testing**: Vitest. `pnpm test` (no services) and `pnpm test:db` (real PostgreSQL)

**Target Platform**: Node.js server

**Project Type**: Next.js web application

**Performance Goals**: unit suite < 10 s (SC-006)

**Constraints**: server-only modules; no secret in logs; build and install without a database

**Scale/Scope**: 17 tables, 6 sub-issues

No `NEEDS CLARIFICATION`. `OD-T02`, `OD-T19`, `OD-T20`, `OD-T21` are resolved. Facts are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass |
| II. Simplicity | Pass: every module answers a sub-issue. No repository layer, no log library |
| III. Verified | Pass: each protection has a test, and removing it is checked to fail |
| IV. Surgical | Pass: the documented model changes only where a test found a gap (`data-model.md`), updated in the same change |
| V. Secure and reproducible | Pass: pinned versions, secrets only through the registry, clean install checked |
| VI. Business rules | Pass: BR-07 and BR-16 enforced in storage; states and roles compared with `src/domain` |
| VII. Custody integrity | Pass: no escrow data stored (`OD-T19`); no transition code here |

Re-checked after design: no violations. Gate 7 (transitions) applies from F-03.

## Project Structure

### Documentation (this feature)

```text
specs/002-data-layer/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md  tasks.md
├── contracts/server-modules.md
└── checklists/requirements.md
```

### Source Code (repository root)

```text
prisma/schema.prisma  prisma/migrations/        # prisma.config.ts at the root
pnpm-workspace.yaml                             # allowed build scripts
vitest.db.config.ts                             # database suite (*.db.test.ts)
src/
├── generated/prisma/                           # generated, ignored by git and lint
└── lib/
    ├── env/                                    # + DATABASE_URL, DATA_ENCRYPTION_KEY, tooling-env-schema.ts
    ├── db/                                     # index.ts (client), actor-role.ts, testing/
    ├── api/                                    # with-request.ts, api-error.ts, audit-log.ts
    ├── logger.ts  redact.ts  encryption.ts
# and src/domain/money.ts                       # amounts, fees, parsing and formatting
```

**Structure Decision**: infrastructure, so `src/lib/` (`docs/engineering/architecture.md` §4). `src/server/` waits
for the first use case (F-03).

## Complexity Tracking

No constitution violations.

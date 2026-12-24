# Implementation Plan: Evidence and file storage (F-14)

**Branch**: `009-evidence` | **Date**: 2026-12-24 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/009-evidence/spec.md`

## Summary

`src/lib/storage/` is the only door to the private bucket. `src/domain/evidence.ts` decides type, completeness, name and who may
submit, without I/O. `src/server/evidence.ts` stores the object, then writes the row and its audit entry under the order lock, and
deletes the object if that fails. Two routes add and list, one serves the file with safe headers. `src/features/evidence/` gives an
uploader and a list that the order page shows in an *Evidence* area. Tracks epic #61 and sub-issues #62–#66.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22. **Primary Dependencies**: new `@aws-sdk/client-s3` 3.1196.0 (server
only). **Storage**: PostgreSQL, no migration; S3-compatible bucket (`adobe/s3mock:5.2.3` locally and in CI).
**Testing**: Vitest unit; `*.db.test.ts` for API, races, failure cleanup and storage (Postgres + s3mock); Testing Library with
happy-dom for components; real browser by hand. **Constraints**: 4 MiB per file enforced on the stream (research); no storage key,
file name or text in audit metadata, and no file name or text in logs; tokens of the style guide only.
**Scale/Scope**: 3 endpoints, 1 area in an existing page, 5 sub-issues.

No `NEEDS CLARIFICATION`. Decisions are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass |
| II. Simplicity | Pass: one dependency (S3 client); own type detection; no table for pending uploads (see research) |
| III. Verified | Pass: each refusal of #63, races, double failure and headers have a test that fails without the change |
| IV. Surgical | Pass: outside the feature, only `withRequest`/`writeAuditLog` (one option each), env registry, the order page slot, test configs, CI service and docs |
| V. Secure and reproducible | Pass: identity from the session; same 404 for foreign orders; S3 credentials only in `serverEnv`; placeholders in CI |
| VI. Business rules | Pass: BR-05, BR-15, BR-16 (audit), `OD-B06`, `OD-B07`, `OD-B14`, `OD-T18`, `OD-T21`. No state or transition is added |
| VII. Custody integrity | Pass: evidence never moves an order or funds; only a lock-and-read of the order row |

Re-checked after design: no violations.

## Project Structure

```text
src/lib/storage/{index,storage.test,storage.db.test}.ts      # put, get, remove; server-only (#62)
src/lib/env/server-env-schema.ts  src/lib/env/classes/{storage-env,server-env}.ts   # S3_* (#62)
src/domain/evidence.ts (+ .test.ts)                           # types, end markers, names, rules (#63, #64)
src/lib/api/read-limited-body.ts (+ .test.ts)                 # cap before reading the body (#63)
src/lib/api/{audit-log,with-request}.ts (+ tests)             # audit in a transaction (#64)
src/server/evidence.ts (+ evidence.db.test.ts)                # submit, list, open (#64, #65)
src/app/api/orders/[id]/evidence/route.ts                     # GET, POST (#64)
src/app/api/orders/[id]/evidence/[evidenceId]/route.ts        # GET file (#65)
src/lib/db/testing/records.ts                                 # + createDispute
src/features/evidence/{schemas,services,hooks,utils,ui,views}/ # uploader, list, image viewer, area (#66)
src/features/orders/views/order-room-view.tsx (+ test)        # + evidence slot
src/app/(wallet)/(app)/(sections)/orders/[id]/page.tsx        # passes <EvidenceArea>
vitest.config.ts  vitest.db.config.ts  .github/workflows/ci.yml  # S3 placeholders; test bucket; s3mock service
docs/engineering/{evidence,data-model,architecture}.md  docs/guides/setup.md  docs/product/app-flow.md  docs/design/ui-style-guide.md
```

## Where the components live in F-14

- The order page gets an *Evidence* area (`evidence` slot of `OrderRoomView`, filled by the route with `EvidenceArea`), for the
  buyer, the seller and the arbiter of a disputed order. It shows the list, and the uploader only for a context in `canAdd`.
- In practice F-14 shows the uploader only for `DISPUTE`: the area does not offer `PAYMENT_RECEIPT`, because F-05 mounts the same
  `EvidenceUploader` inside *I have paid* and uses the returned id for `evidence:<id>` (`OD-T14`). F-07 reuses the area as is and
  `EvidenceList` in the arbiter console.
- No order reaches `IN_DISPUTE` before F-07. Tests build orders in any state with `src/lib/db/testing/records.ts`. The local E2E
  uses a harness outside the repo (`reports/evidence/harness/`) that, after the `.env` check, inserts two `e2e-evidence` orders
  between two real test accounts, one `IN_CUSTODY` and one `IN_DISPUTE` with its history and `Dispute` row. Screenshots come from
  that real page. Nothing demo ships.

## Complexity Tracking

No constitution violations.

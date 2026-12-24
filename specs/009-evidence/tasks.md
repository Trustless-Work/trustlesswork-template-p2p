# Tasks: Evidence and file storage (F-14)

**Input**: `specs/009-evidence/` (plan, spec, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III). Each test must fail without its change. **Migration**: none (data-model.md).

Grouped by GitHub issue, in dependency order: #62 → #63 → #64 → #65 → #66. `[P]` = can run in parallel with the other `[P]` tasks
of the same phase once the tasks they depend on are done. Every task ends with `pnpm lint`, `pnpm typecheck`, `pnpm test` and, where it says so, `pnpm test:db`.

## Phase 1: #62 Storage module (blocks #64, #65)

- [x] T001 Add `@aws-sdk/client-s3@3.1196.0` with pnpm; add `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (all required) to `src/lib/env/server-env-schema.ts`, new `src/lib/env/classes/storage-env.ts`, `src/lib/env/classes/server-env.ts`; placeholders in `vitest.config.ts` and `.github/workflows/ci.yml`; extend `src/lib/env/env.test.ts` for a missing S3 value (FR-001). Files: `package.json`, `pnpm-lock.yaml` and the ones named
- [x] T002 `src/lib/storage/index.ts`: `import "server-only"`; one `S3Client` (path style, checksums `WHEN_REQUIRED`, research); `putObject(bytes, contentType) → key` with key `evidence/<randomUUID()>`, `getObject(key) → { body: ReadableStream, contentType, contentLength }`, `removeObject(key)`; `StorageUnavailableError` and `ObjectMissingError` (FR-001, FR-002). Depends on T001
- [x] T003 [P] `src/lib/storage/storage.test.ts`: importing the module where `server-only` throws fails (pattern of `src/lib/env/env.test.ts`); keys match `^evidence/[0-9a-f-]{36}$` and contain nothing passed in (FR-001, FR-002). Done when: "Importing it from a client component fails"
- [x] T004 [P] `src/lib/storage/storage.db.test.ts` against s3mock: put → get returns same bytes, type and length; remove; get after remove → `ObjectMissingError`; unreachable endpoint → `StorageUnavailableError`. Its own bucket `p2p-evidence-test`, created in `beforeAll` after waiting for the service; `S3_BUCKET` set in `vitest.db.config.ts`; `storage` service (`adobe/s3mock:5.2.3`, health with `wget` as in `compose.yaml`) and `S3_*` in `.github/workflows/ci.yml`. Runs in `pnpm test:db` (FR-003). Done when: "Integration test against the local service"
- [x] T005 [P] Docs: `docs/guides/setup.md` (S3 variables now required; bucket must block public access, with AWS, R2 and Supabase steps; s3mock checks no credentials and serves anonymous reads, so it binds to `127.0.0.1`), `docs/engineering/evidence.md` §7, `docs/engineering/architecture.md` (storage exists), `.env.example` comment (FR-003)

## Phase 2: #63 File validation (blocks #64)

- [x] T006 [P] `src/domain/evidence.ts`: `MAX_FILE_BYTES = 4 * 1024 * 1024`, `MAX_FILES = 5`, text limits; `detectFileType(bytes)` for JPEG, PNG, WebP, PDF; `findFileProblem(bytes, name, declaredType)` → `FILE_EMPTY` | `FILE_TYPE_NOT_ALLOWED` | `FILE_TYPE_MISMATCH` | `FILE_INCOMPLETE` | null with the end rules of FR-006 (JPEG: segment walk to the scan, then the end-of-image marker; trailing bytes accepted, research); `cleanFileName(name, type)` (research). Imports only `src/types` (FR-004–FR-006, FR-009)
- [x] T007 `src/domain/evidence.test.ts` with byte fixtures built in the test: each type complete; `MZ` executable renamed `.jpg`; HTML named `.png`; SVG; PNG named `.pdf`; declared `image/png` on a JPEG; 0 bytes; each type cut in half; JPEG with a trailer and with a fake motion-photo video after `FF D9` → accepted; JPEG with an EXIF thumbnail cut right after the thumbnail's `FF D9` → `FILE_INCOMPLETE`; progressive JPEG with two scans → accepted; JPEG with `FF 00` and restart markers in the scan → accepted; names with folders, controls, bidi marks, 300 characters, no extension. (SC-003). Done when: "Tests: renamed executable, HTML named `.png`, … empty and cut-off file". Depends on T006
- [x] T008 [P] `src/lib/api/read-limited-body.ts` (+ `.test.ts`): 413 `FILE_TOO_LARGE` from `Content-Length` without reading; counts a chunked stream and cancels it past the cap (test asserts the source stream was cancelled before its end); false `Content-Length` smaller than the body; exactly the cap passes. Oversized case of "Tests: … oversized". Done when: "The size limit applies before reading the whole body" (FR-007)
- [x] T009 SHA-256 of the bytes with `node:crypto` in `src/server/evidence.ts` helper `hashBytes`, with a known-vector test in `src/server/evidence.test.ts` (FR-009). Depends on T006

## Phase 3: #64 Evidence API — US1, US3

- [x] T010 `src/lib/api/audit-log.ts`: `writeAuditLog(entry, client = db)`; `src/lib/api/with-request.ts`: `audit.recordedInTransaction()` makes it skip its own row on a 2xx answer only; tests in `with-request.test.ts` (skips on success, still writes on 4xx/5xx after being called) (FR-013)
- [x] T011 `src/domain/evidence.ts`: `findSubmitProblem({ context, reader, state, disputeOpen })` (the problem code or null) with the table of data-model.md, `kindsFor(context)`, `filesLeft(count)`; tests for every context × role (buyer, seller, arbiter) × the six states × dispute open/decided/missing (FR-010, FR-011). Depends on T006
- [x] T012 [US1] [US3] `src/server/evidence.ts` `submitEvidence(session, orderId, request, scope)` (reads `?context=` itself): access as `findOrder` (404); pre-check rule and count; read body with T008 (multipart cap = file cap + 64 KiB, JSON 16 KiB); validate with T006/T009; encrypt texts (`Evidence.textCiphertext`, owner = submitter); `putObject`; transaction: `SELECT … FROM "Order" … FOR UPDATE`, re-check rule, open dispute and count, insert `Evidence`, `writeAuditLog(…, tx)`, `recordedInTransaction()`; on any error after the put, look up `Evidence` by `storageKey` in a transaction that first locks the order row (a commit still being applied ends first): none → `removeObject` (on its failure `log.error("evidence.orphan_object", …)`), exists → keep the object, `log.warn("evidence.commit_unknown_recorded")` and answer 201 with the stored item (one SUCCESS entry, no ERROR: a retry would leave a permanent duplicate), lookup fails → keep it and `log.error("evidence.orphan_object", { …, reason: "unverified" })`; in the other branches the original error is the answer; storage error → 503 `STORAGE_UNAVAILABLE` (FR-008, FR-010–FR-016, FR-018). Add `createDispute` to `src/lib/db/testing/records.ts`. Depends on T002, T008–T011
- [x] T013 [US1] [US3] `src/app/api/orders/[id]/evidence/route.ts` `POST` (`assertSameOrigin` first, `requireSession`, `toOrderId`, `?context=`) and `GET` (`listEvidence`: items oldest first, decrypted texts, author role and name, file metadata with hash, `canAdd`); codes of `contracts/evidence-api.md`. No `PUT`, `PATCH` or `DELETE` export (FR-016, FR-017). Depends on T012
- [x] T014 [US1] [US3] `src/server/evidence.db.test.ts` (Postgres + s3mock): each context × wrong role, wrong state, decided dispute, sixth file → refused with its code; ten simultaneous uploads → five rows and five objects (SC-004); state changed during the upload → 409 and no object; receipt leaves order state and version unchanged (FR-018); row and audit row share the `requestId`, one success row per request; text stored encrypted, list returns it; arbiter `POST` → 403; storage down → 503 `STORAGE_UNAVAILABLE` and no row, texts still accepted (FR-015). Done when: "Wrong role, state or count is rejected"
- [x] T015 [US1] Same file, one test per branch: (a) audit insert throws → no `Evidence`, no audit success row, object gone; (b) same with `removeObject` also failing → `evidence.orphan_object` logged with the key, still 500, no row; (c) the transaction commits but then throws (simulated lost answer) → 201 with the stored item, the object is kept and still downloadable, `removeObject` never called, one SUCCESS audit entry and no ERROR; (c') the same with the commit still being applied when the lookup starts → the lookup waits and gives the same result; (d) the transaction fails and the lookup throws → object kept, `evidence.orphan_object` with `reason: "unverified"`, `removeObject` never called (FR-014, SC-005). Done when: "A failed save leaves no orphan record or file"
- [x] T016 [P] `src/app/api/access.test.ts` count still finds the new routes (401 without session, 403 from another site); a test that the evidence route modules export no `PUT`, `PATCH`, `DELETE` (FR-016)

## Phase 4: #65 Serve files safely — US2

- [x] T017 [US2] `src/server/evidence.ts` `openEvidenceFile(session, orderId, evidenceId, scope)`: same access; evidence of that order and kind `FILE`, else 404 `EVIDENCE_NOT_FOUND` (also a malformed id); arbiter → `writeAuditLog(evidence.read)` before reading, failure → 500; `getObject`; `listEvidence(session, orderId, scope)` writes `evidence.list` for the arbiter the same way; the body is streamed: a storage failure midway is logged (`evidence.stream_failed`) and ends the answer, a client that leaves cancels the storage read, storage down before the first byte → 503 (FR-019, FR-022). Depends on T012
- [x] T018 [US2] `src/app/api/orders/[id]/evidence/[evidenceId]/route.ts` `GET`: streams the body with the six headers of the contract, `Content-Disposition` by type with ASCII and `filename*` names; never the key or another URL (FR-020, FR-021). Depends on T017
- [x] T019 [US2] `src/server/evidence.db.test.ts`: a third user gets 404 on list and file in every state (SC-001); arbiter before any dispute → 404, after → 200 and one audit row per list and file; audit failure → no data; download bytes hash to the stored `sha256` for each type (SC-002); text item and evidence of another order → 404; missing object → 500 and `evidence.object_missing`; no answer contains `evidence/` keys. Done when: "A third user gets 404"
- [x] T020 [US2] Route test of headers (`[evidenceId]/route.test.ts`, service mocked): image inline, PDF attachment, `nosniff`, `sandbox`, `private, no-store`, exact type and length, non-ASCII name encoded. Done when: "The response headers are tested"

## Phase 5: #66 Upload and viewer components — US1, US2

- [ ] T021 [P] Style guide: add a file drop zone and an image viewer (Dialog §5.12) to `docs/design/ui-style-guide.md` before building them; `docs/product/app-flow.md` §5 gets the *Evidence* area (FR-029)
- [ ] T022 [US1] [US2] `src/features/evidence/schemas/evidence-response.schema.ts`, `services/evidence.service.ts` (list with `src/lib/http.ts`; upload with `XMLHttpRequest` and progress; texts as JSON), `hooks/use-evidence.ts` (TanStack Query, invalidates on success), `utils/evidence-text.ts` (plain message per error code). Depends on T013
- [ ] T023 [US1] `src/features/evidence/ui/evidence-uploader.tsx`: props `orderId`, `context`, `filesLeft`, `kinds`, `onSubmitted(id)`; choose, drop, *Take photo* (`capture="environment"` input); preview (blob URL, revoked), name, size, remove before sending, progress, early checks with `detectFileType`/`MAX_FILE_BYTES` on the first bytes; the limits; the warnings "hide data that is not needed" and "evidence cannot be deleted"; reference and note fields for the kinds given (FR-023–FR-025, FR-027). Depends on T022
- [ ] T024 [US2] `src/features/evidence/ui/evidence-list.tsx` and `ui/image-viewer.tsx`: author role and name, time, context, kind, text, file name, type, size, hash with copy; image opens in the viewer, PDF link with `download`; empty, loading, error states (FR-017, FR-026). Depends on T022
- [ ] T025 [US1] [US2] `src/features/evidence/views/evidence-area.tsx`: list plus uploader for `DISPUTE` when in `canAdd`; `src/features/orders/views/order-room-view.tsx` gets an `evidence` slot in an *Evidence* area; `src/app/(wallet)/(app)/(sections)/orders/[id]/page.tsx` passes `<EvidenceArea orderId={id} />` (FR-028). Depends on T023, T024
- [ ] T026 [US1] [US2] Tests with Testing Library: uploader (choose, drop, remove, progress with a fake XHR, each error message, warnings shown, keyboard only, labels and live region for progress and errors); the same uploader rendered with `PAYMENT_RECEIPT` (file and reference) and `DISPUTE` (all kinds); list and viewer (Escape closes, focus returns, PDF has `download`, roles and names); area shows the uploader only with `DISPUTE` in `canAdd`; `order-room-view.test.tsx` renders the slot. Done when: "Usable by keyboard and screen reader", "Reused by payment receipts and disputes" (FR-027, FR-029)

## Phase 6: Polish

- [ ] T027 Docs with the final code: `docs/engineering/evidence.md` (4 MiB, cut-off table and what it misses, JPEG trailers accepted, `?context=`, row and audit together, the three cleanup branches and the orphan log, arbiter reads audited, §2 aligned: the arbiter keeps access after the decision), `docs/engineering/data-model.md` §4 (evidence lock and audit in the transaction), `README.md` if it lists features
- [ ] T028 Review against `.cursor/rules/` (`BFF_SECURITY`, `FEATURE_BOUNDARIES`, `DESIGN_SYSTEM`, `P2P_DOMAIN`), `security-audit`, `vercel-react-best-practices`, `web-design-guidelines`; search every answer and log line of the tests for `evidence/` keys, file names and texts (FR-021)
- [ ] T029 Run `quickstart.md` with the harness in `reports/evidence/harness/`: screenshots desktop and 390 px, light and dark; `curl -I` confirms `sandbox` survives `next.config.ts` (research); real-provider check marked not verified if no bucket is available (SC-001–SC-006). Done when of every issue: "lint, typecheck, tests and build pass" with the six gate results

## Done when → task

| Issue | Done when | Tasks |
| --- | --- | --- |
| #62 | Integration test against the local service | T004 |
| #62 | Importing it from a client component fails | T003 |
| #63 | Tests: renamed executable, HTML named `.png`, oversized, empty and cut-off file | T007, T008 |
| #63 | The size limit applies before reading the whole body | T008 |
| #64 | Wrong role, state or count is rejected | T011, T014 |
| #64 | A failed save leaves no orphan record or file | T015 |
| #65 | A third user gets 404 | T019 |
| #65 | The response headers are tested | T020 |
| #66 | Usable by keyboard and screen reader | T026, T029 |
| #66 | Reused by payment receipts and disputes | T023, T026 |
| all | New behavior has tests that fail without it; lint, typecheck, tests and build pass | every task, T029 |
| #61 | Only the parties and the arbiter can open a file | T019 |
| #61 | The stored hash proves the file has not changed | T019 (SC-002) |

## Dependencies

#62 (T001–T005) and #63 (T006–T009) can run in parallel. #64 needs both. #65 needs T012. #66 needs T013 for data and T017–T018
for opening files; T021 can start any time. Only one dev at a time runs `pnpm test:db` or the stack (shared Postgres, s3mock and
port 3000).

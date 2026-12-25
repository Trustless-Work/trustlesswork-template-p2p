# Tasks: Webhooks and reconciliation (F-13)

**Input**: `specs/010-webhooks/` (spec, plan, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III). Each task ships its tests, co-located, and they fail without the change. Every issue
ends with the gate of `.claude/rules/local-checks.md`: lint, typecheck, test, test:db and build.

**Migration**: one, three nullable columns ([data-model.md](data-model.md)), written by whoever starts first of #58 and #59.

Tasks are grouped by GitHub issue. `[P]` = can run in parallel with the other `[P]` tasks of the same issue. The files are
the ones each task creates or edits.

## #54 Build the webhook receiver

No dependency. Reuses `src/lib/api/read-limited-body.ts` (#63) unchanged. Files: `src/lib/webhooks/**`, `src/app/api/webhooks/trustless-work/route.ts`, `src/lib/env/**`,
`docs/platforms/trustless-work.md`, `docs/engineering/escrow-integration.md`.

- [x] T001 Env: optional `TRUSTLESS_WORK_WEBHOOK_SECRET` (`whsec_` + base64 of 24–64 bytes) and optional `CRON_SECRET` (≥ 32 chars), refused at startup when malformed, the message naming the variable; `serverEnv.webhooks.secret`, `serverEnv.cron.secret`; tests (FR-004, FR-019)
- [x] T002 [P] `standard-webhooks.ts` `verifySignature`: Standard Webhooks known-answer vector (`research.md` §1), two signatures, altered body / id / timestamp, ±301 s, non-integer timestamp, `v1a` item, bad base64, different digest length (FR-004, FR-005)
- [x] T003 [P] Body read with the **existing** `readLimitedBody(request, 65_536)` (`src/lib/api/read-limited-body.ts`), no new reader: route tests that its `ApiError` becomes `413` (over the limit, with and without `content-length`) or `400` (stream broken) with an empty body, nothing stored, only the step code logged (FR-005)
- [x] T004 [P] `envelope.schema.ts`: strict schema of the contract and `inboxRowOf(headers, json)`: header id as key; fallbacks `type`/`network` `"unknown"`, `occurredAt` = `webhook-timestamp`; `IGNORED` with `UNKNOWN_TYPE` / `UNEXPECTED_SHAPE` / `ID_MISMATCH`; `data.escrow` dropped; tests for each fallback (FR-006)
- [x] T005 Route `POST /api/webhooks/trustless-work`: the order of checks of the contract; `503`, `413`, `401` with no body; after a valid signature `400` only for a body that is not JSON or not an object; an authentic unknown type or shape → `204` and an `IGNORED` row; a header id over 80 → `204`, nothing stored, logged; route tests that each refusal stores nothing and logs no body (Done when 1, FR-006, FR-007)
- [x] T006 Test: a valid delivery answers in < 1 s locally while the `after()` work is held open (Done when 2, FR-008, SC-004)
- [x] T007 Docs: `trustless-work.md` §7 (seconds, size cap, verification sample, test answers), `escrow-integration.md` §8 step 1
- [x] T008 Gate (Done when 3)

## #55 Store events in the inbox

Depends on #54 (same route). Files: `src/server/webhook-inbox.ts`, the route, `docs/engineering/escrow-integration.md` §8.

- [x] T009 `storeEvent`: resolve `orderId` (escrow, then a `DEPLOY` transaction's `contractId`); `IGNORED` at insert for another network, no order, `funded`, `milestone_approved`, `ttl_extended`, unknown type; unique id → `"duplicate"`; db test: the same event twice → one row (Done when 1, FR-009, FR-011)
- [x] T010 Route: insert before answering, `204` new / `200` duplicate, then `after(() => processEvent(id))` (FR-010)
- [x] T011 `processEvent`: claim by `attempts` compare-and-set; coalesce (`reconciledAt` ≥ `receivedAt` → `PROCESSED` with no call; reconciled < 10 s ago → left `RECEIVED`); end `PROCESSED` or `FAILED` with a stable `lastError` code (≤ 200 chars, no upstream text); stop at 10 attempts with an `alert: true` log. Db tests: an error leaves the row ready for retry; a claim lost in a crash is retried; two claimers → one runs; 20 deposit events for one order → one reconciliation (Done when 2, FR-010, FR-030)
- [x] T012 Test: `data.escrow` is never stored, even when present and large (FR-009, `OD-T20`)
- [x] T013 Gate (Done when 3)

## #56 Process each event type

Depends on #55 and on **#50 merged** (`recheckDeposit`). Files: `src/server/reconciliation.ts`, `src/lib/trustless-work/{client,schemas}.ts` + fixtures, `src/server/webhook-inbox.ts`, docs.

- [x] T014 **Testnet spike** (throwaway escrows deployed through the beta API with harness keypairs, as `specs/008-custody/research.md` §1; script in `../reports/webhooks/harness/`; aborts unless the `.env` check passes; no app write). Capture the event rows and webhook raw kinds of: a dispute by the buyer and by the seller, a resolve, a milestone status change, an update by a throwaway admin. Confirm who may sign `dispute`. Record them in `research.md` §4 and as fixtures. Kinds that cannot be produced are written down as not seen (FR-012)
- [x] T015 Adapter `readEscrowEvents(contractId, cursor)` with a Zod schema from the live rows, all pages, and recorded fixtures (FR-012)
- [x] T016 `reconcileOrder` steps 1, 2 and 4: confirm pending transactions with `confirmEscrowTransaction`; deposit through `recheckDeposit` while `CREATED` (FR-001, FR-012, FR-013)
  > Note from #55 for T016 and T032: write `Escrow.reconciledAt` only when a reconciliation **finished well**, and write
  > the time it **started**. `processEvent` marks an event received before `reconciledAt` as covered, with no call. A
  > value written after a failed reconciliation would mark those events processed and lose them.
- [x] T017 `processEvent` dispatch for every type of escrow-integration §8, through `reconcileOrder` (including `updated`/`milestones_managed`, whose alert comes only from the events read); a test per type, including `funded` ignored and `deposited` acted on (Done when 1, FR-012, TW-WH-9)
- [x] T018 Db test: a webhook and the page confirm the same `FUND` at the same moment → one history entry (Done when 2, FR-003)
- [x] T019 Db test: the same events in any order, and repeated → the same final state and history (FR-003, TW-WH-6)
- [x] T020 Test: no event path writes the frozen order conditions (FR-014, BR-07)
- [x] T021 Docs: `escrow-integration.md` §8 (one routine; kind → step mapping from T014)
- [x] T022 Gate (Done when 3)

## #57 Record money movements

T023–T025 and T028 have no dependency. T026 needs #50 merged. T027 needs `raiseIntegrityAlert` (T044). Files:
`src/lib/stellar-network.ts`, `src/lib/schemas/horizon.schema.ts`, `src/domain/money-movements.ts`,
`src/server/escrow-transactions.ts`, `src/server/deposit-verification.ts`, `src/server/reconciliation.ts`, docs.

- [x] T023 [P] `readTransactionEffects(hash)`: Horizon effects, all pages, Zod; fixtures of the T008 fund, release and withdraw (FR-015)
- [x] T024 [P] `movementsOf` (pure), order's asset only (`asset_code` + `asset_issuer`): the T008 release → `PAYOUT_TO_BUYER` 1.2179784, `PROTOCOL_FEE` 0.0037020, `PLATFORM_FEE` 0.0123402; the withdraw → `EXCESS_TO_SELLER` 0.4935061 + both fees; a credit in another asset in the same effects → ignored; an unknown recipient or a fee off by one stroop → mismatch; checked with `calculateSettlement` (FR-015, FR-017, FR-028)
- [x] T025 `confirmEscrowTransaction`: for `APPROVE_AND_RELEASE`, `RESOLVE_DISPUTE` and `WITHDRAW_EXCESS` only, read the effects first, then write the `CONFIRMED` update and `createMany skipDuplicates` in one DB transaction; unreadable effects → not yet. `DEPLOY` and `FUND` never read effects. Db tests: reprocessing adds nothing; with the effects reader throwing, a `FUND` still confirms and the order reaches `IN_CUSTODY` (Done when 3, FR-016, FR-029)
- [x] T026 `depositRowsOf(trail, assetContractId)` (only the order's asset contract, summed per `txHash`): rows inside #50's move for the verifying deposit, and on their own in `reconcileOrder` for later deposits; db tests with a third-party deposit of the order's asset (a row) and a foreign token (no row) (FR-015, FR-028)
- [x] T027 `isBalanced` and step 5 of `reconcileOrder`: only with a complete trail and an on-chain balance of 0 in the order's asset; settled order deposits = the rest, else `MONEY_MISMATCH` alert **without hold**; db tests with the T008 numbers, with a foreign token deposited (still balanced, no alert), and with a truncated trail (skipped) (Done when 1, FR-018, FR-028, SC-005)
- [x] T028 Test: each row's `txHash` and network form the explorer link of `src/helpers/stellar.helper.ts` (Done when 2)
- [x] T029 Docs: `data-model.md` §3 sources, `escrow-integration.md` §8 step 5, G-11 (fees recorded on withdraw)
- [x] T030 Gate (Done when 4)

## #58 Add the scheduler route and reconciliation

Depends on #55, #56 and the migration. Files: `src/server/scheduler.ts`, `src/app/api/cron/tick/route.ts`,
`scripts/jobs-dev.ts`, `package.json`, docs.

- [x] T031 Migration if #59 has not written it yet (data-model.md; review the SQL; `pnpm db:migrate` locally only)
  > Already written in #55 (see T040): nothing left for this task.
- [x] T032 `runTick`: the four steps of the contract, a 25 s budget, a batch of 25, steps as an array; `reconciledAt` = start time of each reconciliation; open orders first, closed ones (≤ 7 days) only after them and at most hourly; a Trustless Work budget of 30 calls per run; the first 429 stops the key-using steps, `Retry-After` (60 s by default) kept in module memory and honored by the next ticks; step 1 only calls `confirmEscrowTransaction`, never ends a transaction by the clock. Db tests: an expired `BUILT` the network has not passed stays; 40 open and 40 closed orders → only open ones run; a 429 on the third order → no further key call this run and in the next tick before `Retry-After`; steps 1 and 4 still run (FR-002, FR-020, FR-030)
- [x] T033 Route `GET /api/cron/tick`: constant-time `CRON_SECRET`; missing, wrong or unset → `401`; tests (Done when 3, FR-019)
- [x] T034 Db test: a `SUBMITTED` `FUND` with no webhook → confirmed and `IN_CUSTODY` after the runs (Done when 1, SC-002)
- [x] T035 Db test: two `runTick` at once → no duplicate transition, money row or adoption (Done when 2, FR-019)
- [x] T036 `scripts/jobs-dev.ts` + `pnpm jobs:dev`: every 30 s, refuses a non-local URL, prints counts only; test (FR-026)
- [x] T037 Test: `cron.tick` structured log with counts and results, no secret (FR-020)
- [x] T038 Docs: `setup.md` §2 and §6 (`jobs:dev` exists), deploy scheduler line
- [x] T039 Gate (Done when 4)

## #59 Detect unexpected on-chain effects

T040–T045 need nothing else. T046 depends on #56. Files: `prisma/**`, `src/domain/outside-action.ts`,
`src/server/integrity.ts`, `src/server/order-transitions.ts`, `src/server/escrow-transactions.ts`, `src/server/deposit.ts`,
`src/server/reconciliation.ts`, `docs/guides/operations.md`, `docs/README.md`, docs.

- [ ] T040 Migration `Order.holdAt`, `Order.holdCode`, `Escrow.reconciledAt` + index (data-model.md); review the SQL; `docs/engineering/data-model.md` §5 schema
  > Already written in #55: `prisma/migrations/20261224120000_order_hold_escrow_reconciled`. A second migration,
  > `20261224130000_money_movement_escrow_key`, keys `MoneyMovement` by `(escrowId, txHash, kind)`.
- [x] T041 [P] `classifyOutsideAction` (pure) → `accept` / `skip` / `{ alert, hold }`, at ledger close time. Every row of `research.md` §7 and its "Who can cause what" table: a party dispute (accepted); an early release (alert + hold); an out-of-time status change by the buyer (alert, **no hold**); a dispute outside the allowed states (alert, no hold); our keys (`PLATFORM_KEY_OUTSIDE_APP`, hold); no verifier (`OUTSIDE_ACTION_UNVERIFIED`, hold only if money moves); a stranger's deposit, foreign token, TTL extension or non-role actor → `skip`, never an alert (FR-021, FR-022, FR-024, FR-031, SC-008)
- [x] T042 `adoptTransaction`: the `CONFIRMED` row of data-model; a race on `txHash` re-reads; db test (FR-021)
- [x] T043 [P] Dispute verifier: the on-chain escrow reads disputed; signer is the buyer or seller (FR-021)
- [x] T044 `raiseIntegrityAlert(…, { hold })`: audit row, plus the hold when `hold` (first holding alert wins), in one DB transaction; `ESCROW_CHANGED` with hold when the events read shows `updated` or `milestones_managed` (FR-022, FR-024)
- [x] T045 Hold guards: `moveOrder` and `storeBuilt` refuse with `409 ORDER_ON_HOLD`; `confirmEscrowTransaction` keeps the transaction and money and skips the move; db tests (FR-023)
- [x] T046 `reconcileOrder` step 3; db tests: a direct buyer dispute → `IN_DISPUTE` with an adopted `DISPUTE`; a direct release in `IN_CUSTODY` → alert, hold, state unchanged, its money rows recorded (Done when 1, SC-006, FR-015)
- [x] T047a `scripts/orders-lift-hold.ts` + `pnpm orders:lift-hold <orderId> --reason <text>`: clears `holdAt`/`holdCode`, writes a `HOLD_LIFTED` audit row, never sets a state; db test (`research.md` §9)
- [x] T047 Runbook `docs/guides/operations.md` §Integrity alerts + `docs/README.md` index; `escrow-integration.md` §10 G-14 (FR-025)
- [x] T048 Gate (Done when 2)

## #60 Add webhook tooling and guide

Depends on #54 (#55 for the duplicate answer). Files: `scripts/webhooks-test.ts`, `package.json`, `docs/guides/setup.md`.

- [x] T049 `scripts/webhooks-test.ts` + `pnpm webhooks:test` with `--type`, `--contract`, `--duplicate`, `--bad-signature`, `--old-timestamp`; refuses a non-local URL; prints status codes only; tests (Done when 1, FR-026)
- [x] T050 `setup.md` §5: tunnel, Backoffice path `/api/webhooks/trustless-work`, secret rotation, recovery after an outage (FR-027)
- [x] T051 E2E Part A of quickstart (harness, local and testnet reads); report with ids and hashes (epic Done when 2 and 3)
- [ ] T052 E2E Part B, real delivery: **needs a tunnel, not verified** until run; if run, it closes the epic's Done when 1 and #60 Done when 2 (SC-001). Not verified, waived by the owner on 2026-12-25
- [x] T053 Gate

## Coverage

| Issue | Done when | Tasks |
| --- | --- | --- |
| #53 | Real testnet webhooks confirm a deposit | T052 (tunnel) |
| #53 | Without webhooks the scheduler reaches the same result | T034, T051 |
| #53 | Duplicate, late, unordered or forged → no wrong state | T005, T009, T018, T019, T035 |
| #54 | Invalid / old / altered → 401, nothing stored | T002, T005 |
| #54 | 2xx well below 15 s | T006 |
| #55 | Twice → one row, one effect | T009, T018 |
| #55 | Error → ready for retry | T011 |
| #56 | Every type, any order, repetition | T017, T019 |
| #56 | Webhook and polling → one history entry | T018 |
| #57 | Deposits = other movements | T027 |
| #57 | Each row opens the right transaction | T028 |
| #57 | Reprocessing adds nothing | T025 |
| #58 | Lost webhook confirmed by next runs | T034 |
| #58 | Two runs, no duplicate effects | T035 |
| #58 | Missing or wrong secret → 401 | T033 |
| #59 | Direct dispute accepted, early release alerts | T041, T046 |
| (correction) | A stranger can cause no alert, hold or money row | T024, T026, T027, T041 |
| #60 | A developer without a tunnel tests the receiver | T049, T051 |
| #60 | A real testnet event arrives following the guide | T052 (tunnel) |

## Order and parallel work

| Wave | In parallel | Shared files and merge order |
| --- | --- | --- |
| 1 | #54 (→ #55), #57 (T023–T025, T028), #59 (T040–T045) | `escrow-transactions.ts`: #57 T025 and #59 T045 edit different functions; merge #57 first, #59 rebases |
| 2 | #55, #60, #56 (once #50 is merged) | the route: #54 → #55 → #60 |
| 3 | #58, then #59 T046, #57 T026–T027 | `reconciliation.ts`: #56 → #58 / #59 / #57 |

- `pnpm test:db` and port 3000: one developer at a time. Every issue has db tests.
- T014 and T051 need testnet and harness keypairs, no person. T052 needs a tunnel and the Backoffice.

## Analyze (2026-12-24)

31 requirements, 54 tasks. Every requirement has a task, every task cites a requirement or a Done when, and every Done when
of #53–#60 has a task. No constitution conflict. Findings, fixed before handing over:

1. #57 says "payouts from the confirmed transaction", but TW event payload fees use mixed units (`research.md` §3). The source
   is now Horizon effects; the TW fields are not used (T023, T024).
2. #55 "respond first, process after" with `after()` alone would lose an event on a crash: the row is written before the
   answer, and the scheduler retries (T010, T011, `research.md` §2).
3. #59 "block further actions" had no storage without a new state: hold columns plus a guard in `moveOrder` and builds
   (T040, T045). Lifting a hold is T047a (`OD-B20`).
4. Raw kinds of dispute, resolve, status change and update were not observed live: spike T014 comes before the mapping (T015,
   T017). The plan must not guess them.
5. The deposit rows need #50's move: T026 is ordered after #50 and touches its file only to add rows.
6. #58 and #59 both need the migration: one migration, whoever starts first (T031 / T040).
7. `escrow-integration.md` §8 says `milestone_status_changed` "confirms `PAYMENT_MARKED`". In F-13, a status change the app did
   not send raises `OUTSIDE_ACTION_UNVERIFIED` until F-05 adds its verifier. That is stricter, not contrary, and T021 records
   it.

Second pass after the PM review (2026-12-24), fixed:

8. Foreign tokens: anyone can send any token to an escrow, and the trail lists it. Without a filter, a worthless token would
   break the balance, raise `MONEY_MISMATCH` and hold the order, so a stranger could freeze any order. Deposits and effects
   now count only the order's asset (FR-028; T024, T026, T027). A review of the whole design for the same class of problem
   (`research.md` §7) found no other path for a stranger: TTL extensions, non-role actors and deposits are skipped;
   `ESCROW_CHANGED` comes from the events read, not from the webhook; `MONEY_MISMATCH` never holds and runs only on a
   complete trail. Two more limits came out of it: dust-deposit webhooks are coalesced per order (T011), and #50's 10-page
   trail limit is reported to #50.
9. T003 wrote a second body reader: it now reuses `src/lib/api/read-limited-body.ts`, and its `ApiError` becomes a bodiless
   413/400.
10. An authentic unknown shape got `400`, which TW would retry 8 times and which could disable the endpoint. Now `400` only
    for a body that is not JSON or not an object; everything else is stored `IGNORED` with a reason (FR-006; T004, T005).
11. Rate limits: the estimate was about 125 Trustless Work calls per tick. Now there is a 30-call budget, a stop at the first
    429 with `Retry-After`, and open orders first, closed ones hourly (FR-030; T032).
12. A Horizon outage could stop deposits. `DEPLOY` and `FUND` no longer read effects, with a test (FR-029; T025).
13. Hold scope: a buyer could freeze the seller's funds with one out-of-time status change. Now only effects that move money
    or change control hold; approved by the owner (`OD-B19`; FR-022, FR-031; T041).

Nothing automatic runs on a held order (`OD-B20`). This binds the tick steps of F-06 and F-07.

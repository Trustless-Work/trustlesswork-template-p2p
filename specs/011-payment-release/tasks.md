# Tasks: Payment, chat and release (F-05)

**Input**: `specs/011-payment-release/` (spec, plan, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III). Each task ships its tests, co-located, and they fail without the change. Every
issue ends with the gate of `.claude/rules/local-checks.md`: lint, typecheck, test, test:db and build.

**Migration**: none.

**Owner decisions**: `OD-B21`, `OD-B22`, `OD-B23`, decided on 2026-12-25 (`docs/product/decisions.md`). Each one is one
constant; the tasks that touch them are marked `(OD-xx)`.

Tasks are grouped by GitHub issue. `[P]` = can run in parallel with the other `[P]` tasks of the same issue. The files
listed are the ones each issue creates or edits.

## Shared (before #69 and #70)

Files: `src/lib/trustless-work/client.ts`, `schemas.ts`, `fixtures/`, `src/domain/outside-action.ts`,
`src/server/integrity.ts`, `src/server/escrow-transactions.ts`.

- [x] T001 [P] Adapter `buildChangeMilestoneStatus` and `buildApproveAndRelease`, single-release v2 REST paths (TW-SDK-4), zod schemas, fixture tests incl. `ESCROW_ALREADY_RELEASED` and `ESCROW_SIGNER_MUST_BE_APPROVER_AND_RELEASE_SIGNER` mapping (FR-007, FR-013)
- [x] T002 [P] `F13_VERIFIED_STEPS` gains `MARK_PAID` and `APPROVE_AND_RELEASE` (name kept: its comment already says "F-05 adds its steps"); `isMarkPaidInvocation` (the step's own landed transaction only) and `isReleaseVerified` (its transaction + `released` + the seller's approval, facts that only ever become true); `readLandedInvocation(txHash)` in `stellar-network.ts`; tests per signer role and per field; a notice still verified when the escrow already reads disputed or released; a late ledger time → `OUTSIDE_ACTION_NOT_ALLOWED` without hold for the buyer (FR-033, FR-031)
- [x] T003 `integrity.ts`: dispatch each verified step to its chain verifier (as `verifyPartyDispute`); `reconcileOrder` applies provable steps in ledger order (after #59 T046, on top of its repair step); db tests: a direct buyer `payment_marked` in time is adopted and moves to `PAYMENT_MARKED` with `submittedAt` = ledger close time; another status string → alert, no hold; **notice and dispute both on the chain before the first read → `PAYMENT_MARKED`, then `IN_DISPUTE`, both in the history**; the page's confirm of a step whose rule fails only on state leaves it pending, with no alert (FR-033, FR-036, Edge Cases)
- [x] T004 `escrow-transactions.ts`: `ORDER_ACTION_OF` gains `MARK_PAID` and `APPROVE_AND_RELEASE`; extract the write-ahead claim and send into one internal function (used by submit and, in #71, by the platform signer); existing tests unchanged and green (FR-032)

## #68 Reveal payment details in custody

No dependency. Files: `src/domain/payment-details.ts`, `src/server/payment-details.ts`,
`src/app/api/orders/[id]/payment-details/route.ts`, `docs/engineering/data-model.md` §3.

- [x] T005 [P] `DETAILS_STATES` (OD-B21) and `paymentReference(id)`: the last 8 hex characters, `XXXX-XXXX`; unit tests: two ids with the same timestamp part (created in the same second) get different references; the result has no character of the timestamp part (FR-001, FR-005)
- [x] T006 `getPaymentDetails(orderId, session)`: buyer only in `DETAILS_STATES`, seller in every state but `CREATED` (nobody before the deposit, FR-002), others `404`; decrypt; first reveal audited once under the order lock (two parallel calls → one row); no detail in logs or audit metadata; db tests per actor × state (FR-001–FR-004, #68 Done when 1, 2)
- [x] T007 Route `GET …/payment-details` with `no-store`; route tests per actor; a test that `GET /api/offers*`, `GET /api/orders/[id]` and the escrow and deposit routes never contain the decrypted value (SC-005, #68 Done when 1)
- [x] T008 Gate (#68 Done when 3)

## #69 Implement mark as paid

Depends on Shared T001–T004. Files: `src/server/payment-notice.ts`,
`src/app/api/orders/[id]/payment-notice/route.ts`, `src/server/escrow-transactions.ts` (effect),
`src/domain/escrow-config.ts` (`MILESTONE_STATUS_PAID`), `docs/engineering/escrow-integration.md` §5, §6.

- [x] T009 `preparePaymentNotice`: buyer, `IN_CUSTODY`, before `paymentDeadlineAt`, not held; `storeBuilt(MARK_PAID)`; evidence `p2p-evidence:<latest receipt id>` or none; idempotent while valid; db tests incl. the seller (403), `CREATED` (409), late (409 `DEADLINE_PASSED`), held (409) (FR-006, FR-007, FR-034, #69 Done when 1)
- [x] T010 Effect of a `CONFIRMED` `MARK_PAID` in `confirmEscrowTransaction`: proven by its hash, then `moveOrder(PAYMENT_NOTICE)`; a refused move leaves it `CONFIRMED` with the effect pending; db tests: `confirmationDeadlineAt` = +60 min; signed before the deadline and confirmed after it → still `PAYMENT_MARKED`; **a `CONFIRMED` `MARK_PAID` with no transition is applied by a scheduler run with no page open** (needs #59 T046) (FR-009, FR-031, FR-037)
- [x] T011 [P] Test: a receipt added through F-14 without a signature leaves the order `IN_CUSTODY` and creates no transaction (FR-008, #69 Done when 3)
- [x] T012 [P] `confirmOpenSteps(orderId, action)` for F-06: confirms every `SUBMITTED` transaction of that action; db tests: a submitted `MARK_PAID` that landed before the payment deadline ends `PAYMENT_MARKED`; **a submitted `APPROVE_AND_RELEASE` that landed before the confirmation deadline ends `COMPLETED`, not `IN_DISPUTE`** (FR-035)
- [x] T013 Route `POST …/payment-notice`; route tests per actor; E2E check that the escrow stays funded and unreleased (FR-010, #69 Done when 2)
- [x] T014 Docs: `escrow-integration.md` §5 row "Mark paid" (evidence format), §6 reuse paragraph (`confirmOpenSteps`)
- [x] T015 Gate (#69 Done when 4)

## #70 Implement confirm and release

Depends on Shared T001–T004. Files: `src/server/release.ts`, `src/app/api/orders/[id]/release/route.ts`,
`src/server/escrow-transactions.ts` (effect), `docs/engineering/escrow-integration.md` §5.

- [x] T016 `prepareRelease`: seller, `PAYMENT_MARKED`, before `confirmationDeadlineAt`, not held; `storeBuilt(APPROVE_AND_RELEASE)`; db tests: the buyer (403), `IN_CUSTODY` (409), `IN_DISPUTE` (409), held (409), **after the confirmation deadline (409 `DEADLINE_PASSED`), and a submit after it refused**; signed in time and confirmed late → `COMPLETED` (FR-011, FR-031, #70 Done when 1)
- [x] T017 Effect: its hash + `verifyRelease` → `payoutRowsOf` → `moveOrder(SELLER_CONFIRMATION, money)`; db tests: `COMPLETED` only after `released`; payout + fees = order amount to the stroop; effects not readable → `CONFIRMED` with the effect pending; **a `CONFIRMED` `APPROVE_AND_RELEASE` with no transition is applied by a scheduler run with no page open** (needs #59 T046) (FR-014, FR-015, FR-037, SC-003, #70 Done when 2)
- [x] T018 `ESCROW_ALREADY_RELEASED`: db tests that the send keeps `SUBMITTED` with the code, and both paths end `COMPLETED`: our transaction landed; another release landed (adopted outside action) and ours expires (FR-016, #70 Done when 3)
- [x] T019 Route `POST …/release`; route tests per actor (FR-011, #70 Done when 1)
- [x] T020 Gate (#70 Done when 4)

## #71 Return excess funds

Depends on #70 and on F-13 #58 (the scheduler) for T024. Files: `src/lib/trustless-work/client.ts`
(`buildWithdrawRemainingFunds`), `src/domain/excess.ts`, `src/server/excess.ts`, `src/server/platform-signer.ts`,
`src/server/scheduler.ts`, `docs/platforms/trustless-work.md` (G-11), `docs/engineering/escrow-integration.md` §5.

- [x] T021 [P] Adapter `buildWithdrawRemainingFunds({ contractId, signer, distributions })`; fixture tests (FR-017)
- [x] T022 [P] `MIN_EXCESS` (OD-B22) and `EXCESS_WATCH_DAYS` (OD-B23); `excessFromRows(movements)` = Σ `DEPOSIT` − Σ payouts, excess returns and fees, and `shouldReturnExcess(excess, order)` pure: false below the minimum, outside the window, or when the order is not `COMPLETED`; unit tests; `excessText` (`src/features/custody/utils/deposit-text.ts`) tells the seller both limits before depositing (FR-017, FR-018, FR-020)
- [x] T023 `platformSubmit(txId)`: only rows whose signer is a platform key; signs with the matching server key; the shared claim and send of T004; the key never logged; tests: a party's row refused; one `SUBMITTED` per order (FR-032)
- [x] T024 `returnExcess(orderId)`: `COMPLETED` with an applied release, not held, no open transaction, database excess ≥ minimum → then (only then) `readOnChainBalance` and chain `released` → all of it to `order.sellerAddress`; confirmed → `EXCESS_TO_SELLER` + fee rows; db tests: before settlement nothing; held nothing; no excess in the rows → 0 Trustless Work calls; the distribution address is always the seller's; a failure is retried on the next run (FR-017–FR-020, #71 Done when 2)
- [x] T025 After #58: hook `returnExcess` into the hourly reconciliation of closed orders (not every tick); test with a fake clock that an order is checked at most once an hour within 7 days and the calls count in the tick's budget of 30 (FR-020, `research.md` §7)
- [x] T026 E2E: 1.05 deposited for 1 → seller receives the excess minus fees; document the measured fees (G-11) (SC-004, #71 Done when 1)
- [x] T027 Gate (#71 Done when 3)

## #72 Build the order chat

No dependency (can start at once). Files: `src/domain/chat.ts`, `src/server/chat.ts`,
`src/app/api/orders/[id]/messages/route.ts`, `src/features/chat/**`, `src/lib/redact.ts` (chat body key).

- [x] T028 [P] `src/domain/chat.ts`: `CHAT_MAX_LENGTH`, `CHAT_RATE`, `canReadChat(role, state)`, `canWriteChat(role, state)`; tests per role × state (FR-021, FR-024)
- [x] T029 `listMessages` (latest page, `before`, `after`, keyset on `(createdAt, id)`, `hasOlder`) / `postMessage`: `toPlainText` + `findTextProblem`; rate count under the order lock (11th in 60 s → `429` with `retryAfterSeconds`; 20 parallel → at most 10 stored); body never logged; db tests (FR-022, FR-023, FR-027, #72 Done when 1)
- [x] T030 Route `GET|POST …/messages`; route tests: stranger 404, arbiter reads only in `IN_DISPUTE`, arbiter writing 403, closed order 409; **60 messages: the latest page has 50 and `hasOlder`, `before` returns the first 10 (also for the arbiter in a dispute)**; `before` with `after` → 400 (FR-021, FR-024, FR-025)
- [x] T031 [P] `ChatPanel`: text nodes only, no linkify, polling 5 s paused when hidden, `aria-live` announcement of the other party's new messages; tests: `<script>` shown as text, a URL is not a link, announcement fires (FR-022, FR-025, FR-026, #72 Done when 2, 3)
- [x] T032 Gate (#72 Done when 4)

## #73 Build payment and release screens

Depends on #68, #69, #70 (and #72 for the chat slot). Files: `src/features/payment/**`,
`src/features/orders/ui/next-step.tsx`, `src/features/orders/views/order-room-view.tsx`, `src/app/api/orders/[id]/route.ts`
(`result`), `docs/product/app-flow.md` §5.

- [x] T033 [P] `PaymentDetailsCard` (copy buttons, countdown) and `SellerWaiting` (account the buyer received); tests (FR-004, FR-005)
- [x] T034 [P] `MarkPaidFlow`: optional receipt (existing `EvidenceUploader`, `PAYMENT_RECEIPT`), then `useApprove` phases; test that the state changes only on the server's answer (FR-029)
- [x] T035 [P] `ReleaseFlow`: warning BR-05/BR-06 before the button, receipts list, phases; tests (FR-012, FR-029)
- [x] T036 `result` in `GET /api/orders/[id]` from money rows; `TradeResult` (gross, fees, net, links); tests (FR-030)
- [x] T037 `next-step.tsx`: one primary action per state × role of app-flow §5; table test over every cell (FR-028, #73 Done when 1, 2)
- [x] T038 Browser E2E (quickstart Part A on testnet + screenshots at 1280 and 390, light and dark; axe) (SC-001, SC-002, SC-006) — with a test-side wallet in place of Cavos (screens, not Cavos: see T041)
- [x] T039 Docs: `app-flow.md` §5 (result screen, chat), `escrow-integration.md` §5 (verified steps), `data-model.md` §3 (reveal audit)
- [x] T040 Gate (#73 Done when 3)

## Epic close (#67)

- [ ] T041 Part B with two people in the browser (Cavos), full trade to `COMPLETED` (#67 Done when 1) — needs people
- [x] T042 Search every answer of the run for the payment details and the secrets; check that no notice or receipt moved funds (#67 Done when 2) — automatic part only, over the T038 run (answer bodies, page storage, URLs, server log; request bodies and headers were not recorded): payment details only in the payment-details answers of buyer and seller, 0 secret values outside the repo's public local defaults; Horizon shows no funds moved by the 3 notices, and receipts are off-chain rows

## Coverage

| Requirement | Tasks |
| --- | --- |
| FR-001–FR-005 | T005–T007, T033 |
| FR-006–FR-010 | T009–T013 |
| FR-011–FR-016 | T016–T019, T035 |
| FR-017–FR-020 | T021–T026 |
| FR-021–FR-027 | T028–T031 |
| FR-028–FR-030 | T033–T037 |
| FR-031 | T002, T010 |
| FR-032 | T004, T023 |
| FR-033 | T002, T003 |
| FR-034 | T009, T016, T024 |
| FR-035 | T012 |
| FR-036 | T003 |
| FR-037 | T010, T017 |
| SC-001, SC-002 | T038, T041, T042 |
| SC-003 | T017 |
| SC-004 | T026 |
| SC-005 | T007, T042 |
| SC-006 | T031, T038 |

## Order and parallel work

1. **At once, in parallel**: T001, T002, T004 (Shared), #68, #72. They touch different files; only Shared edits
   `escrow-transactions.ts` and `integrity.ts`.
2. **After F-13 #59 (T046)**: T003, which builds the ledger-order application on top of #59's repair step in
   `reconcileOrder`.
3. **After Shared**: #69 and #70 in parallel. Both add an effect to `confirmEscrowTransaction`: two separate branches,
   so whoever merges second rebases. Their "applied with no page open" tests (T010, T017) also need #59 T046.
4. **After #70**: #71 (T021–T024). T025 waits for F-13 #58.
5. **After #68, #69, #70**: #73 (it can start its UI with fixtures earlier).
6. Last: T041, T042.

Only one dev at a time may use port 3000 or run `pnpm test:db` (the `reports/.db-lock`).

Files outside this feature that other open issues also touch: `src/server/escrow-transactions.ts`, `integrity.ts`,
`reconciliation.ts` (F-13 #57, #59), `scheduler.ts` (F-13 #58). Coordinate before editing them.

## Analyze (2026-12-25)

- **Coverage**: 35 of 35 FRs and 6 of 6 SCs have a task; every task cites a requirement, a Done when, a gate or the docs.
  42 tasks, no gaps or duplicates.
- **Open**: nothing. `OD-B21`, `OD-B22` and `OD-B23` were decided on 2026-12-25.
- **Dependencies outside F-05**:
  - T025 needs F-13 #58 (the scheduler), which is still open.
  - T003, T010 and T017 need the repair step for pending effects that #59 is adding inside `reconcileOrder` (T046).
  - T003 and T004 edit `integrity.ts`, `reconciliation.ts` and `escrow-transactions.ts`, which open F-13 issues (#57,
    #59) also touch.
- **Fixed during analysis**:
  - T019 had no citation.
  - The quickstart re-sent a confirmed release through the app's submit route, which refuses it first. It now goes
    through the adapter.
  - `F13_VERIFIED_STEPS` keeps its name instead of being renamed, to avoid churn in F-13 callers.
- **Consistent with**: business-context §5 (no new state), BR-01/02/04/05/06, OD-B09/B11/B14/B17/B19/B20,
  OD-T03/T11/T14/T15, and escrow-integration §5 rows "Mark paid" and "Confirm payment". The state table is unchanged.

## Analyze, round 2 (2026-12-25, after review)

The PM's review asked for five fixes, all applied without a migration:

1. **Reference**: from the random end of the uuid v7 (last 8 hex characters, `XXXX-XXXX`), not its timestamp start.
   The collision odds are in `research.md` §5. Touched FR-005, the clarification, plan #68, contract §1 and T005.
2. **Release deadline**: FR-035 covers `APPROVE_AND_RELEASE` before the confirmation timeout. Also added: an edge case,
   User Story 3 scenarios 6–7, `DEADLINE_PASSED` in contract §3, and T012 and T016.
3. **Verifiers check the step itself**: no "absence of later steps". Steps are applied in ledger order (FR-036),
   with an edge case and T003's db test: notice + dispute before the first read → `PAYMENT_MARKED`, then
   `IN_DISPUTE`.
4. **Pending effects**: what retries a `CONFIRMED` step whose effect is not applied is stated precisely: the repair
   step of #59 T046 (FR-037). There is one test per step (T010, T017).
5. **Chat paging**: `before` with `hasOlder` (FR-025, contract §4, T029, T030).

Also decided: the excess watch runs in #58's hourly reconciliation of closed orders, from the database. It costs 0
Trustless Work calls unless there is an excess, then 2 (`research.md` §7, contract §6, T024, T025).

Coverage: 37 of 37 FRs and 6 of 6 SCs; 42 tasks.

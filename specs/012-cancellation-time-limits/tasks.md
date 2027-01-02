# Tasks: Cancellation and time limits (F-06)

**Input**: `specs/012-cancellation-time-limits/` (spec, plan, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III). Each task ships its tests, co-located, and they fail without the change. Every
issue ends with the gate of `.claude/rules/local-checks.md`: lint, typecheck, test, test:db and build.

**Migration**: none.

**Owner decisions**: `OD-B24`, `OD-B25`, `OD-B26`, decided on 2027-01-01 (`docs/product/decisions.md`). The tasks that
touch them are marked `(OD-xx)`.

Tasks are grouped by GitHub issue. `[P]` = can run in parallel with the other `[P]` tasks of the same issue. Up to three
developers: Dev A takes Shared, then #77, then #78; Dev B takes #75 then #76; Dev C takes #79 from day 1 (plan §Issue
order). No two parallel issues edit the same file.

## Shared first delivery (before #75, #76, #77, #78)

One PR. Files: `src/lib/trustless-work/client.ts`, `schemas.ts`, `fixtures/`, `src/domain/settlement.ts`,
`src/domain/escrow-config.ts` (`TRUSTLESS_WORK_FEE_ADDRESS`), `src/domain/order-state-machine.ts`,
`src/server/platform-signer.ts`, `src/server/escrow-transactions.ts`, `src/server/settlement-intent.ts`,
`src/server/scheduler.ts`.

- [x] T001 [P] Adapter `buildDispute` and `buildResolveDispute`, single-release v2 REST paths, zod schemas, fixture tests
  incl. the six dispute codes of research §4 mapped to `EscrowServiceError`, an empty distributions list refused before
  the call (FR-013, FR-014, FR-040)
- [x] T002 [P] `src/domain/settlement.ts`: `disputeReason`, `isPlatformDisputeInvocation`, `isResolveToSellerInvocation`
  (argument 1 pinned to `TRUSTLESS_WORK_FEE_ADDRESS`); unit tests on decoded calls of the real E1/E5 transactions: refuses
  another address, amount, function, signer, contract, reason, a second entry (FR-015, FR-016, SC-005, #77 Done when 2)
- [x] T003 [P] `nextSettlementStep(facts)` pure, in the same file: one test per row of plan #77 steps 1–7 (held, open
  row, live build, released, party dispute before intent, balance < 0.01, not disputed, disputed, resolve confirmed)
  (FR-006, FR-007, FR-017, FR-020, `OD-B26`)
- [x] T004 [P] `platform-signer.ts`: `PLATFORM_KEYS` adds `PLATFORM_WALLET_SECRET_KEY`; `hasSettlementKeys()`; tests: a
  platform-wallet row is signed, a party row refused (`NOT_PLATFORM`), an unknown address `NO_KEY`, the key never in a
  log line (FR-039)
- [x] T005 [P] State machine: time rule per state; `PARTY_DISPUTE` "before deadline" in `IN_CUSTODY` only;
  `BUYER_CANCELLATION` and `SELLER_CANCELLATION` "before deadline"; `actionsOf` hides them from the deadline on; tests at
  deadline −1 ms, =, +1 ms; `PARTY_DISPUTE` in `PAYMENT_MARKED` still allowed after the confirmation deadline (FR-028,
  BR-09, BR-13, `OD-B25`)
- [x] T006 `escrow-transactions.ts` effects of platform rows: cancellation `DISPUTE` → no move and no `Dispute` row;
  confirmation `DISPUTE` → `moveOrder(CONFIRMATION_TIMEOUT)` + one `Dispute` row (`PLATFORM`); `RESOLVE_DISPUTE` proven by
  its hash and a chain read `resolved` → `movementsOf` rows, then `moveOrder(<intent>)` when not final (actor: the
  intent's starter, reason = intent); db tests: rows add up to the balance with E1's
  1.2440206 (0.0037320 / 0.0124402 / 1.2278484); a late resolve on a `CANCELLED` order writes rows only; history never has
  `IN_DISPUTE` for a cancellation; a resolve landed but the read not `resolved` yet stays pending (FR-018, FR-019,
  FR-026, FR-038, #77 Done when 3)
- [x] T007 `settlement-intent.ts` `acceptSettlement`: db tests per action × actor × state; declaration row (buyer, `v1`, time) in
  the same transaction (FR-003); `TRANSACTION_IN_FLIGHT` with a `SUBMITTED` row; `ORDER_ON_HOLD`; same action twice → one intent, one
  declaration; another action while set → `SETTLEMENT_PENDING` (FR-009, FR-011, #76 Done when 3)
- [x] T008 `scheduler.ts`: `limits` step (share `LIMITS_CALLS` 15, own cursor, one step per order per visit, start only
  with ≥ 5 left in share and run); closed share moved right after it; `TickOperations.advanceLimit` and `dueLimits`;
  unit tests with fakes: worst-case run uses 27 of 30 in the order of research §7; closed share and its return (7) always
  run; a 429 stops `limits` too; missing keys log `cron.limits_off` once per run (FR-029, FR-030)
- [x] T009 Concurrency test: two `runTick` at once on the same db with a fake Trustless Work → one `DISPUTE`, one
  `RESOLVE_DISPUTE`, one transition per order (partial unique index) (FR-037)
- [x] T010 Gate

## #75 Cancel before deposit

Depends on Shared. Files: `src/server/cancellation.ts`, `src/app/api/orders/[id]/cancel/route.ts`,
`src/domain/cancellation.ts`.

- [x] T011 [P] `src/domain/cancellation.ts`: `DECLARATION_TEXT`, `DECLARATION_VERSION`, body schema (strict, version
  `v1`); unit tests (FR-031)
- [x] T012 `cancelOrder` in `CREATED`: seller without declaration, buyer with it; no escrow and no live build →
  `CANCELLED` at once and the offer's amount back; otherwise `202` settling; db tests per actor, buyer without
  declaration refused (FR-001–FR-005, #75 Done when 1)
- [x] T013 Cancel against deposit (FR-004): a `SUBMITTED` `FUND` → `409 TRANSACTION_IN_FLIGHT`; a `BUILT` one → accepted, the
  seller's send refused with `SETTLEMENT_PENDING`; db test racing cancel and `claimAndSend` in parallel: exactly one wins
  (`IN_CUSTODY` without intent, or intent set and the fund refused) (FR-006, FR-008, #75 Done when 2)
- [x] T014 Route `POST …/cancel` with `no-store`; route tests per actor and per code of contract §1; the declaration
  stored only from the body, never from a header or query (SC-006, #75 Done when 1)
- [x] T015 Gate (#75 Done when 3)

## #76 Cancel in custody with declaration

Depends on Shared and #75 (same files, same developer). Files: `src/server/cancellation.ts`, route,
`src/domain/buyer-pause.ts`, `src/server/orders.ts`, `src/app/api/me/route.ts`.

- [x] T016 `cancelOrder` in `IN_CUSTODY`: buyer only, declaration, before the payment deadline; seller → `403`; db tests
  (FR-009, #76 Done when 1 and 2)
- [x] T017 `confirmOpenSteps(orderId, "MARK_PAID")` first; a notice `SUBMITTED` or `CONFIRMED` without its move →
  `409`; db tests (FR-010)
- [x] T018 While it settles every other action is refused: notice prepare, release prepare, deposit, another cancel, a
  wallet notice (alert, no hold); db tests (FR-011, #76 Done when 3)
- [x] T019 Missing settlement keys → `503 SETTLEMENT_UNAVAILABLE`, nothing written; test (FR-029)
- [x] T020 [P] `buyer-pause.ts` `pausedUntil(rows, now)` pure (OD-B24): 3 counted in 24 h → third + 24 h; 2 → null; 3
  over 24 h + 1 ms → null; `CREATED`, seller and `DEPOSIT_TIMEOUT` cancellations never counted; unit tests (FR-012)
- [x] T021 `takeOffer` refuses `409 BUYER_PAUSED` before taking liquidity; `GET /api/me` adds `buyerPausedUntil`; db
  tests with a fixed clock: refused at end −1 s, accepted at the end; selling not paused (FR-012, SC-008, OD-B24)
- [x] T022 Gate (#76 Done when 4)

## #77 Return funds through the settlement resolver

Depends on Shared. Files: `src/server/settlement.ts`, `src/domain/excess.ts`, `src/server/excess.ts`,
`src/features/custody/utils/deposit-text.ts`.

- [x] T023 `advanceSettlement`: one step per call from `nextSettlementStep`; dispute with `storeBuilt(DISPUTE, serves)`
  + `platformSubmit(isPlatformDisputeInvocation)`; resolve for the balance just read + `platformSubmit(
  isResolveToSellerInvocation)`; db tests with a fake client: full path to `CANCELLED`; ≤ 5 calls per visit (FR-013–FR-017)
- [x] T024 Already disputed by a party after the intent → no second dispute, resolve pays the seller; party dispute
  before the intent → `reconcileOrder` applies `PARTY_DISPUTE`, intent cleared, no funds move; db tests (FR-020, E2)
- [x] T025 Balance changed after the build: the resolve fails (`#17`) → next visit builds for the new balance; balance
  < 0.01 and never disputed → `CANCELLED` without on-chain step; db tests (FR-007, FR-017, `OD-B26`)
- [x] T026 Crash tests: stop after intent, dispute `BUILT`, `SUBMITTED`, `CONFIRMED`, resolve `BUILT`, `SUBMITTED`,
  `CONFIRMED` without move; each resumes to `CANCELLED` with one dispute and one resolve landed; a `BUILT` row past
  `expiresAt` is rebuilt, a `SUBMITTED` one only ended by the network (SC-004, #77 Done when 1)
- [x] T027 Hold: a held order pauses at its next step and resumes after the lift; db test (FR-027, OD-B20)
- [x] T028 [P] `excess.ts` domain: `shouldReturnExcess` accepts `CANCELLED`; tests at 7 days and 7 days + 1 ms, 0.0099999
  and 0.01 (FR-041, OD-B26); `excessText` mentions cancelled orders
- [x] T029 `returnExcess` on `CANCELLED`: resolved escrow → withdraw; never disputed → dispute, then resolve at the next
  visit; `excessFromRows` counts `RETURN_TO_SELLER`; db tests; the scheduler budget test of T008 still holds (FR-041)
- [x] T030 Gate (#77 Done when 4)

## #78 Time limits

Depends on #77. Files: `src/server/time-limits.ts`, `docs/engineering/escrow-integration.md` §6.

- [x] T031 `dueLimits`: not held, not final, intent set or past the state's deadline, `CREATED` without escrow included,
  rotation by id; db tests (FR-021)
- [x] T032 Deposit timeout: every sent `FUND` confirmed by hash first; a fund sent before the deadline → `IN_CUSTODY`;
  none → `DEPOSIT_TIMEOUT` intent, #75 path; tests at deadline −1 ms, =, +1 ms (FR-021, FR-022, #78 Done when 1)
- [x] T033 Payment timeout: `confirmOpenSteps(MARK_PAID)`; escrow `payment_marked` not judged → wait; a notice sent
  before the deadline → `PAYMENT_MARKED`; else `PAYMENT_TIMEOUT` and `advanceSettlement`; a wallet dispute sent after the
  deadline → alert without hold, order `CANCELLED`; one sent before → `IN_DISPUTE`; tests around the deadline (FR-023–
  FR-025, FR-028, `OD-B25`, #78 Done when 1)
- [x] T034 Confirmation timeout: `confirmOpenSteps(APPROVE_AND_RELEASE)`; released → nothing; disputed → no own dispute;
  else platform dispute → `IN_DISPUTE` with `Dispute` row; a release sent before → `COMPLETED`; tests around the deadline
  (FR-024, FR-026)
- [x] T035 Fixed-clock sweep: `PAYMENT_MARKED` never `COMPLETED` or `CANCELLED` by time; `IN_DISPUTE` never moved; a held
  order never started; actor `platform` and the reason on every timeout (FR-027, FR-038, SC-002, #78 Done when 2 and 3)
- [x] T036 Bound test: fake clock, tick each minute, 3 due orders with escrow → decided at the first tick, `CANCELLED`
  by the 5th tick after the deadline, `IN_DISPUTE` by the 4th; 6 due orders → one more tick; with the closed share busy (FR-030, SC-003)
- [x] T037 Docs `escrow-integration.md` §6 (limits step, bound); gate (#78 Done when 4)

## #79 Screens

No dependency to start (against `contracts/cancellation-api.md`); wiring after #75/#76. Files:
`src/features/cancellation/**`, `src/features/orders/utils/order-text.ts`, `src/features/orders/ui/next-step.tsx`,
`src/features/orders/views/accept-offer-view.tsx`, `src/features/payment/ui/mark-paid-flow.tsx`.

- [x] T038 [P] `CancelDialog`: buyer's unchecked box with the `v1` text, send disabled until ticked; seller without it;
  fee lines and estimates, "No funds move." with nothing deposited; component tests + axe (FR-031, FR-032)
- [x] T039 [P] `DeadlineNotice` on `TimeLeft`: consequence text per state and role; warning from 5:00; one live region
  that changes at most twice per deadline; tests with fake timers (FR-033, FR-034, SC-007, #79 Done when 1 and 2)
- [x] T040 [P] Buyer warning in `mark-paid-flow.tsx`: shown at 5:00 and 4:59, not at 5:01, not for the seller, not held,
  not settling, not after the deadline; test (FR-042, SC-008, OD-B25)
- [x] T041 `describeStep`: *Returning funds* while settling with the buyer's do-not-pay warning; cancelled texts per
  reason and actor; "In dispute: not confirmed in time"; amounts, fees and `CopyRows` hashes; `ACTIONS` cancel wired to
  the dialog; tests per text (FR-035, FR-036)
- [x] T042 Accept page: `buyerPausedUntil` → text in local time, button disabled; `BUYER_PAUSED` answer shown the same
  way; tests (FR-012)
- [x] T043 Review against `DESIGN_SYSTEM`, `web-design-guidelines`, `vercel-react-best-practices`; screenshots 1280/390,
  light/dark (quickstart Part B)
- [x] T044 Gate (#79 Done when 3)

## #74 Epic checks

Depends on all issues.

- [x] T045 Testnet run of every ending (quickstart Part A 1–13), every hash in the report (#74 Done when 1 and 2,
  SC-001). Run against the app on `localhost:3000` and `pnpm jobs:dev --interval 60` on a database of its own, with
  0.1 USDC orders and deadlines and the hourly mark moved in that database; step 13 on one order stopped four times
- [x] T046 Two-person run (quickstart Part B) with screenshots. Test wallets in place of the Cavos sign-in; the screen
  reader checked through the page's live regions, not with a screen reader
- [x] T047 Docs pass: `escrow-integration.md` §5/§6, `app-flow.md` §5, `data-model.md` match the final code (FR-040);
  full gate

## Done-when map

| Issue | Done when | Tasks |
| --- | --- | --- |
| #74 | Every waiting step has a limit that works with no page open | T008, T031–T036, T045 |
| #74 | The seller recovers the deposit, net of fees, in every cancellation with custody | T006, T023–T026, T029, T045 |
| #74 | Time never releases or cancels an order after the payment notice | T034, T035 |
| #75 | The buyer cannot cancel without the declaration | T011, T012, T014 |
| #75 | Cancelling and depositing at once ends in one consistent result | T013 |
| #75 | Tests fail without it; gate | T015 |
| #76 | The seller can never cancel in custody | T016 |
| #76 | The server requires the declaration | T014, T016 |
| #76 | No other action while it settles | T007, T018 |
| #76 | Tests fail without it; gate | T022 |
| #77 | Tests stop the process after each step and it resumes | T026 |
| #77 | A signer test rejects other addresses and actions | T002, T004 |
| #77 | The history never shows `IN_DISPUTE` for a cancellation | T006 |
| #77 | Tests fail without it; gate | T030 |
| #78 | Controlled clock before, at and after each limit | T005, T032–T034 |
| #78 | `PAYMENT_MARKED` never `COMPLETED` or `CANCELLED` by time | T035 |
| #78 | Nothing moves an order in `IN_DISPUTE` | T035 |
| #78 | Tests fail without it; gate | T037 |
| #79 | The text says what happens when time ends in each state | T039 |
| #79 | The countdown is not announced every second | T039 |
| #79 | Tests fail without it; gate | T044 |

# Tasks: Custody (F-04)

**Input**: `specs/008-custody/` (spec, plan, research, data-model, contracts, quickstart)

**Tests**: required (Constitution III). Each task ships its tests, co-located, failing without the change. Every issue ends
with the gate of `.claude/rules/local-checks.md` (lint, typecheck, test, test:db, build). **Migration**: none (data-model.md).

Grouped by GitHub issue. `[P]` = can run in parallel with the other `[P]` tasks of the same issue. Files are the ones each task
creates or edits.

## #46 Build the Trustless Work adapter

No dependency. Files: `package.json`, `pnpm-lock.yaml`, `src/lib/trustless-work/**`, `src/lib/env/classes/trustless-work-env.ts`,
`src/lib/env/server-env-schema.ts` (two keys), `src/lib/env/server.ts`, `eslint.config.mjs`, `docs/platforms/trustless-work.md`,
`docs/engineering/escrow-integration.md`.

- [x] T001 Install `@trustless-work/escrow-js@1.0.0-beta.4` exactly; add optional `TRUSTLESS_WORK_API_URL` (default beta host) and `TRUSTLESS_WORK_API_KEY` to the server env (FR-001, FR-005)
- [x] T002 [P] `amounts.ts`: decimal string ↔ API number, `toFixed(7)`, refuse ≥ 10^8 or non-finite, with tests (FR-004)
- [x] T003 [P] `schemas.ts`: Zod for build, deploy build, send-transaction (three shapes), read-model detail, deposits page, on-chain escrow, balances, Problem Details; fixtures from the live answers of research §1 (FR-002)
- [x] T004 `errors.ts`: `EscrowServiceError` kinds (`rejected`, `rate_limited`, `timeout`, `unavailable`, `unexpected`), `code`, `traceId`, user message by `code` (FR-003)
- [x] T005 `client.ts` (`server-only`): the functions of plan §Adapter, `timeoutMs` 15 s, REST `fetch` for single-release approve-and-release and the three reads the SDK lacks (FR-001, FR-005)
- [x] T006 Tests with recorded answers for success, 4xx, 429, timeout and an unexpected shape, for a build, a submit and a read (Done when 1)
- [x] T007 Test that importing the adapter where `server-only` rejects fails, as `src/lib/db/index.test.ts`; ESLint `no-restricted-imports` of `@cavos/kit` escrow exports, with a test (FR-006, Done when 2)
- [x] T008 **Testnet fee measurements (G-11, TW-FEE-5)**: script `../reports/custody-adapter/harness/fee-spike.ts` of research §3 (throwaway seller, buyer, admin and arbiter keypairs with USDC from the DEX path of research §1, no faucet; the platform wallet and settlement resolver of T014, read from `.env` without printing); record balances and hashes; update TW-FEE-3, TW-FEE-5, G-11; if rounding differs, fix `src/domain/money.ts` with a test; if withdraw charges fees, report to the PM for the owner (FR-007, SC-006). Depends on T014. **Blocks closing the epic, not the other issues.**
- [x] T009 Update `docs/platforms/trustless-work.md` and `escrow-integration.md` §7, §9 with research §1 (pin, `approvals.target`, SAC trustline, numbers in on-chain reads, no default timeout, no hash lookup, Horizon) (FR-005)
- [x] T010 Gate (Done when 3)

## #47 Create the platform wallets

No dependency; parallel with #46. Overlap with #46: `server-env-schema.ts` and `server.ts` (append-only keys; whoever merges
second rebases). Files: `scripts/wallets-create.ts`, `package.json` (script), `src/lib/env/classes/escrow-env.ts`,
`src/lib/env/server-env-schema.ts`, `src/lib/env/env.test.ts`, `src/server/orders.ts`, `src/app/api/offers/[id]/orders/*.db.test.ts`,
`.env.example`, `docs/guides/setup.md`, `README.md`.

- [x] T011 Env: `PLATFORM_WALLET_SECRET_KEY`, `SETTLEMENT_RESOLVER_SECRET_KEY`, `ESCROW_ADMIN_ADDRESS`; group rule with `TRUSTLESS_WORK_API_KEY` and `ARBITER_WALLET_ADDRESS` (all or none); valid seeds and addresses; four addresses distinct; message names the variable; `escrowEnv.platformAddresses`; tests for repeated, invalid, partial and empty (FR-009, Done when 2)
- [x] T012 `src/server/orders.ts`: the four addresses in `areWalletsDistinct` (only the arbiter when the escrow settings are absent); the platform wallet trustline read with the buyer's (missing → 409 `OFFER_UNAVAILABLE`, unreadable → 503 `STELLAR_UNAVAILABLE`), with db tests (FR-010)
- [x] T013 `scripts/wallets-create.ts` + `pnpm wallets:create`: testnet only; three keypairs; friendbot; USDC trustline on the platform wallet; print the lines once and the offline advice for the admin secret; write nothing; unit test of the network refusal and the printed shape with a mocked network (FR-008)
- [ ] T014 Run it on testnet **without showing stdout**: `umask 077 && pnpm --silent wallets:create > <templates>/reports/custody-wallets/wallets.env` (outside the repo; check mode 600); merge the three app keys into `.env` with a command that prints only key names; the admin secret stays only in that file; no secret in terminal logs, transcripts or reports, only public addresses. Then T045 or T008 proves them in a real escrow (Done when 1, "real deploy" = real escrow, spec Clarifications)
- [x] T015 Docs: `setup.md` §3–§4 and §6 (`wallets:create` exists), `.env.example` comments, README (FR-008)
- [x] T016 Gate (Done when 3)

## #48 Build, verify and relay transactions

Depends on #46 (T005). T017–T018 can start at once. Files: `src/lib/stellar-transaction.ts`, `src/lib/stellar-network.ts`,
`src/lib/schemas/horizon.schema.ts`, `src/server/escrow-transactions.ts`,
`src/app/api/orders/[id]/escrow-transactions/[txId]/{submit,confirm}/route.ts` and tests.

- [x] T017 [P] `inspectSignedXdr` (pure): unparsable, fee-bump, hash ≠ stored, source ≠ signer, missing or wrong signature, `maxTime` passed, with tests built from real testnet XDRs and generated keypairs (FR-012)
- [x] T018 [P] `findTransaction(hash)`: one Stellar RPC `getTransaction` (status, ledger, `latestLedgerCloseTime`, `oldestLedgerCloseTime`); Horizon root then `/transactions/{hash}` only outside retention; `resolveFate` (pure) of research §2; tests: success, failed, not found with the node past `maxTime` → expired, **clock past expiry but node behind → still confirming, no rebuild**, outside retention, RPC down (FR-014)
- [x] T019 `storeBuilt`: lock the order row, re-check state and step, return the live `BUILT` of the order (expired only by the network rule of T018) or insert with `expiresAt` from the XDR; db tests: two concurrent builds give one, a `BUILT` past our clock but not past the network is returned again, a `BUILT` found landed is handled as submitted (FR-011, FR-014, FR-022)
- [x] T020 `submit` route: session, same origin, expected signer, inspection, conditional `BUILT → SUBMITTED` before sending; answers classified as research §2: 429 → stays `SUBMITTED`, same-hash resend accepted, other resend refused; any other failure → `errorCode` = its code, hash lookup, `SUBMITTED` unless the network says `FAILED` or landed (a refusal never ends it); the claim runs under the lock of the order row with the checks on the fresh order (a cancellation between check and claim sends nothing); db tests for each class and: altered XDR, another order's XDR, wrong signer, fee-bump, expired, repeated (Done when 1, FR-012, FR-013, FR-014)
- [x] T021 Test that a successful `send-transaction` answer leaves the order state and version unchanged (Done when 2, FR-013)
- [x] T022 `confirmEscrowTransaction(txId, { requestId })` + `confirm` route: no session inside the function; resolution table of data-model; final → idempotent; clears `unsignedXdr`, keeps `errorCode`; `FAILED` only when the network says so (a refusal never ends it); db tests: timeout after sending then hash found, not found with the node behind `maxTime` while our clock is past it (stays `SUBMITTED`, no rebuild), not found with the node past `maxTime` (`EXPIRED`, rebuild allowed), 429 then same-hash resend, `BAD_SEQ` with the hash found (landed), a refusal kept `SUBMITTED` with its code then `EXPIRED` by the network, two confirmations at once, no second build while `SUBMITTED` (Done when 3, FR-014, FR-015, FR-016, FR-017)
- [x] T023 Logs and audit entries carry `txHash`, never XDR; test through `redact` (FR-017)
- [x] T024 Gate (Done when 4)

## #49 Implement deposit: deploy and fund

Depends on #47 (T011) and #48 (T019, T022). Files: `src/domain/escrow-config.ts`, `src/domain/deposit.ts`,
`src/server/deposit.ts`, `src/app/api/orders/[id]/deposit/route.ts`, `src/server/escrow-transactions.ts` (deploy effect) and tests.

- [x] T025 [P] `buildEscrowConfig` (pure) exactly escrow-integration §3, nothing personal; snapshot test of the payload; tests of the role invariants (TW-ROLE-1/2/3) (Done when 1, FR-018)
- [x] T026 [P] `nextDepositStep` (pure), tests for every row of data-model "Deposit steps" (FR-022)
- [x] T027 `GET/POST /api/orders/[id]/deposit`: seller only, `checkTransition(DEPOSIT_VERIFIED)` for actor and time, readiness (XLM ≥ `MINIMUM_XLM`, trustline, USDC ≥ amount), escrow settings present, build deploy or fund (fund only with a confirmed `Escrow`), `storeBuilt`; map `ESCROW_RECEIVER_TRUSTLINE_MISSING`; db tests incl. deposit after the deadline refused at build and at submit (Done when 3, FR-019, FR-020, FR-023)
- [x] T028 Deploy effect in `confirmEscrowTransaction`: on-chain read of the predicted `contractId`, create `Escrow` (reference only), link the `DEPLOY` row; db tests: lagging indexer, confirm twice, never two escrows (FR-021, FR-022)
- [x] T029 db test: fund built and rejected (left `BUILT`, then expired), later fund rebuilt on the same `Escrow` (Done when 2, FR-022)
- [x] T030 Gate (Done when 4)

## #50 Verify the deposit

Depends on #49 (T025, T028). Files: `src/domain/deposit-verification.ts`, `src/server/deposit-verification.ts`,
`src/server/escrow-transactions.ts` (fund effect) and tests.

- [ ] T031 `verifyDeposit` (pure): one test per check of data-model, plus partial funding, third-party funding (counts nothing, blocks nothing), excess, anomalies and a lagging indexer (pending, not failed) (Done when 1, FR-024, FR-025, FR-027)
- [ ] T032 `recheckDeposit(orderId, { requestId })` and the fund effect: reads (all deposit pages), verify, audit `DEPOSIT_CHECK_FAILED`, on pass `moveOrder(DEPOSIT_VERIFIED)` with the `FUND` transaction; db tests: payment deadline set on entering custody, confirmed after the deadline but sent before → custody, repeated confirmation moves once (FR-015, FR-024, FR-026, FR-028)
- [ ] T033 Test that no answer before or after this step contains payment details, and that `IN_CUSTODY` is unreachable without `recheckDeposit` (Done when 2; showing them is F-05 #68, spec Clarifications)
- [ ] T034 Gate (Done when 3)

## #51 Build the deposit flow in the order room

Depends on the contract only; can start with #49 using mocked services; finishes after #50. Files:
`src/features/custody/{schemas,services,hooks,ui,views}/deposit-*`, `src/features/orders/views/order-room-view.tsx` (+ slot),
`src/app/(wallet)/(app)/(sections)/orders/[id]/page.tsx` (one prop), `docs/product/app-flow.md`, landing "not built yet" text.

- [ ] T035 Services and hooks for `GET/POST /deposit`, submit and confirm; poll confirm every 3 s while `SUBMITTED`; schemas of the contract (FR-031)
- [ ] T036 Seller view: three steps × preparing / approve in wallet / sending / confirming; why two approvals; messages and fixes for rejection, expiry, no XLM, no USDC, no trustline, buyer without trustline, escrow not configured; tests per message (FR-029, FR-030)
- [ ] T037 Tests: a reload at each server step renders that step; nothing done before the server says so (Done when 1, 2, FR-031)
- [ ] T038 Buyer view "deposit in progress", no pay instruction; `IN_CUSTODY` appears without reload (FR-032)
- [ ] T039 Style guide, loading/empty/error, 360 px, keyboard, light/dark; review with `web-design-guidelines` and `vercel-react-best-practices` (FR-036)
- [ ] T040 Gate (Done when 3)

## #52 Build the escrow panel

Depends on #46 (T005) and #47 (T011, role names). Parallel with #48. Files: `src/server/escrow-panel.ts`,
`src/app/api/orders/[id]/escrow/route.ts`, `src/features/custody/{services,hooks,ui}/escrow-panel*`, the order page (one prop),
`docs/engineering/architecture.md`.

- [x] T041 `GET /api/orders/[id]/escrow`: access as `GET /api/orders/[id]` (parties; arbiter only if disputed; same 404); fetch the detail each time; named roles; viewer and explorer URLs; `{ exists: false }` without escrow; db tests of access (Done when 1, FR-033, FR-034)
- [x] T042 Test that the database holds only the `Escrow` reference after a deposit fixture, and that the route writes nothing (Done when 2, FR-021)
- [x] T043 Panel UI with its own error and retry; the rest of the page unaffected; tests (FR-035, FR-036)
- [x] T044 Gate (Done when 3)

## Epic #45 — closing

- [ ] T045 **Harness run** (a developer, no person): `quickstart.md` Part A with throwaway keypairs against the real app, Trustless Work beta and testnet, incl. rejection and resume, altered XDR and third-party funding, using the wallets of T014; record ids and hashes (epic Done when 1, #47 Done when 1, SC-001)
- [ ] T046 Search the built client bundles and every answer for the API key and `S…` seeds; `security-audit` of the adapter, pipeline and routes (epic Done when 2, SC-004)
- [ ] T047 Query the database after the E2E: only references (epic Done when 3, SC-005)
- [ ] T048 Docs of anything that changed: data-model, architecture, app-flow, decisions (`OD-T10` pin); write the handoff of plan "What F-13 reuses" in `escrow-integration.md` §6 and §8, including F-06's rule to settle a `SUBMITTED` `FUND` by hash before a deposit timeout (epic step "Docs updated", FR-016, FR-028)
- [ ] T049 **Cavos run** (people): `quickstart.md` Part B, only what needs the vault: real sign-in, `signXdr` hashes for deploy and fund, both approval windows, a real rejection, screenshots (epic Done when 1, SC-007)

## Done when → tasks

| Issue | Done when | Tasks |
| --- | --- | --- |
| #45 | Testnet deposit with two signatures, `IN_CUSTODY` only after checks | T045, T049, T031, T032 |
| #45 | API key and platform keys never reach the browser | T007, T046 |
| #45 | No copy of escrow details | T042, T047 |
| #46 | Recorded answers: success, 4xx, 429, timeout, unexpected shape | T006 |
| #46 | Client import fails | T007 |
| #46 | Gate | T010 |
| #47 | Wallets work in a real deploy | T014 + T045 or T008 (not T049) |
| #47 | Repeated or invalid addresses stop the app | T011 |
| #47 | Gate | T016 |
| #48 | Rejected: altered, other order, wrong signer, fee-bump, expired, repeated | T017, T020 |
| #48 | Submit answer alone never changes the state | T021 |
| #48 | Network failure after sending never double action | T022 |
| #48 | Gate | T024 |
| #49 | Snapshot test fixes the payload | T025 |
| #49 | Rejecting the second signature continues with the same escrow | T029 |
| #49 | Deposit after the deadline refused | T027 |
| #49 | Gate | T030 |
| #50 | One test per check, partial, third-party, excess, anomalies, lagging indexer | T031 |
| #50 | Buyer sees payment details only after this step | T033 |
| #50 | Gate | T034 |
| #51 | Reload continues | T037 |
| #51 | Nothing shown done before the server confirms | T037 |
| #51 | Gate | T040 |
| #52 | Only parties and arbiter | T041 |
| #52 | No escrow detail in the database | T042 |
| #52 | Gate | T044 |
| (plan) | G-11 and TW-FEE-5 measured on testnet | T008 |

## Order and parallel work

| Wave | Issues in parallel | Shared files |
| --- | --- | --- |
| 1 | #46, #47 | `server-env-schema.ts`, `server.ts` (append-only keys); merge #46 first |
| 2 | #48, #52 (+ T008 of #46 any time) | none |
| 3 | #49, then #50; #51 against the contract | `escrow-transactions.ts` (#48 → #49 → #50, in order); `order/[id]/page.tsx` (#51 and #52, one prop each) |

- `pnpm test:db` and port 3000: one developer at a time; #47, #48, #49, #50 and #52 have db tests.
- Only T049 needs people signed in with Cavos. T008, T014 and T045 run without a person; USDC comes from the testnet DEX (research §1).

## Analyze (2026-12-24)

36 requirements, 49 tasks: every requirement has a task, every task cites a requirement or a Done when, every Done when of
#45–#52 has a task. No constitution conflict. Findings, fixed before code:

1. Deposit steps ignored a deposit sent in time and confirmed after the deadline: rows reordered (data-model).
2. FR-028 (F-06 and F-13 handoff) had no task: added to T048.
3. "Escrow not configured" and "buyer without trustline" had no message task: added to T036.
4. T012 did not say what happens without escrow settings: only the arbiter is compared then.
5. `escrow-integration.md` §7 says `approvalsTarget` and implies the issuer as trustline; live reads differ (research §1): fixed by T009.

Second pass after the PM review (2026-12-24), fixed:

6. Expiry by our clock (+30 s) could declare a landed deploy or fund dead behind a lagging Horizon: expiry now needs one Stellar
   RPC answer whose latest ledger closed after `maxTime` without the hash (research §2); the same rule governs replacing a
   `BUILT`, which is never replaced while alive (T018, T019, T022).
7. "4xx → FAILED" was one bucket: 429, definite rejections and possibly-landed codes are separated; `FAILED` only with the hash
   absent (T020, T022, contract).
8. Secrets of `wallets:create` now never reach a log or report (T014, plan).
9. E2E split: harness without people (T045, closes #47 "real deploy" with T014) and Cavos run (T049); USDC from the testnet DEX,
   no faucet step (T008, T045).

Left as is: #46/#47 share two env files (append-only), #51/#52 share one page line; both declared above.

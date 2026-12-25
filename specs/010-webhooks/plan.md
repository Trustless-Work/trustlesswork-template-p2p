# Implementation Plan: Webhooks and reconciliation (F-13)

**Branch**: `010-webhooks` | **Date**: 2026-12-24 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/010-webhooks/spec.md`

## Summary

The receiver verifies the Standard Webhooks signature with `node:crypto` on the raw bytes and stores the envelope before
answering. `after()` tries processing once; the scheduler retries anything left.

Processing never trusts the event. It calls one routine, `reconcileOrder`, which:

- confirms the order's pending transactions with F-04's `confirmEscrowTransaction`;
- reads the escrow's event history;
- adopts the allowed outside actions as confirmed transactions, or raises an integrity alert with a hold;
- leaves the deposit to #50's `recheckDeposit`.

`moveOrder` stays the only writer of the order. The money record comes from Horizon effects of each confirmed transaction
(payouts and fees) and from the TW deposits trail (deposits). One migration adds the order hold and the escrow's
last-reconciled time. Tracks epic #53 and sub-issues #54–#60.

## Technical Context

- **Language/Version**: TypeScript 5 (strict), Node.js 22 (scripts need ≥ 22.18 for type stripping, as `wallets:create`).
- **Dependencies**: no new package. `node:crypto` for HMAC (`research.md` §1). The rest already exists: Next.js 16.5.1
  `after()`, Prisma 7, Zod 4, the Trustless Work adapter (`src/lib/trustless-work/`) and the Horizon/RPC reader
  (`src/lib/stellar-network.ts`).
- **Storage**: PostgreSQL. One migration, three nullable columns ([data-model.md](data-model.md)).
- **Testing**: Vitest. Locally signed requests. Recorded TW events and Horizon effects of the T008 escrows as fixtures.
  `*.db.test.ts` for the inbox, claims, races and holds. A manual tunnel check, reported as not verified until run.
- **Constraints**: no body, header, signature or XDR in logs. 2xx well under 15 s. No float math for money.
- **Scale/Scope**: 2 routes, 1 routine, 2 scripts, 7 sub-issues.

No `NEEDS CLARIFICATION`. The owner's answers are `OD-B16`, `OD-B17`, `OD-B19` and `OD-B20`.

**Facts re-checked for this plan (2026-12-24)**

- Trustless Work webhook signing, retries, events and testing pages (`research.md` §1).
- Live events and deposits endpoints, and Horizon effects (§3, §4).
- Next.js 16.5.1 `after`, background jobs, `maxDuration` and Route Handler body docs in `node_modules/next/dist/docs` (§2).
- Cavos: not used by this feature. No wallet signs anything here.

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass: spec, plan and tasks before code; #56 starts with a short testnet spike for the raw kinds not yet seen (T014) |
| II. Simplicity | Pass. No new dependency, queue or lock table. One routine behind webhook and scheduler. Claims use `attempts`, not a new status. Three columns |
| III. Verified | Pass. Known-answer signature vector. Every event type, duplicate, out-of-order and race has a test. Money is checked against T008 |
| IV. Surgical | Pass. Outside new files: `escrow-transactions.ts` (money rows, held order), `order-transitions.ts` (hold guard), #50's `recheckDeposit` (deposit rows), `deposit.ts` build guard, env, docs |
| V. Secure and reproducible | Pass. Signature before parsing, size cap before reading, constant time, no explanation, secrets only in `serverEnv`, scripts refuse non-local URLs |
| VI. Business rules | Pass. §5 table untouched (a hold is not a state); BR-02, BR-07, BR-16; `OD-T05`, `OD-T11`, `OD-T19`, `OD-T20` |
| VII. Custody integrity | Pass. Events only signal; the chain decides; one transition path; outside actions accepted only by domain rule plus verifier, otherwise held |

Re-checked after design: no violations.

## Design

### Receiver (#54) — `src/app/api/webhooks/trustless-work/route.ts`, `src/lib/webhooks/`

- `standard-webhooks.ts` (pure, `server-only`).
  - `verifySignature({ secret, id, timestamp, signatures, body: Uint8Array, nowSeconds })` → `boolean`.
  - It splits on spaces and keeps the `v1,` items. It compares 32-byte digests with `timingSafeEqual` after a length check.
    Timestamp: integer seconds within ±300 s.
  - Tests: the known-answer vector (`research.md` §1), two signatures (rotation), an altered body, an altered id, an
    altered timestamp, ±301 s, a non-integer timestamp, a `v1a` item, bad base64.
- The body is read with the **existing** `readLimitedBody(request, 65_536)` of `src/lib/api/read-limited-body.ts` (#63). No
  new reader. The route wraps only this call in `try/catch`: on an `ApiError` it returns
  `new Response(null, { status: error.status })` (413 `FILE_TOO_LARGE`, or 400 `UPLOAD_INTERRUPTED`) and logs the step
  code. It does not use the shared JSON error answer, which would put a message in the body.
- `envelope.schema.ts`: `inboxRowOf(headers, json)` always returns a storable row: the header id, the fallbacks for
  `type`/`network`/`occurredAt`, numbers bounded to their columns, no NUL character, and `IGNORED` with a reason only when
  `type`, `network` or `contractId` is unusable or the type is unknown (`research.md` §1). It also returns the names of
  the secondary fields it converted or dropped, for a warning. `data.escrow` is dropped.
- Route: the order of checks in [contracts/webhooks-api.md](contracts/webhooks-api.md). After a valid signature, only a
  body that is not JSON or not an object gets `400`. Every other authentic body gets `204`, or `200` for a duplicate.
  `401`, `413` and `503` have no body.
- Env: `TRUSTLESS_WORK_WEBHOOK_SECRET` is optional; if set, it needs `whsec_` + base64 of 24–64 bytes, checked at startup.
  `CRON_SECRET` is optional; if set, at least 32 characters. `serverEnv.webhooks.secret` and `serverEnv.cron.secret` are
  exposed only to these routes.

### Inbox (#55) — `src/server/webhook-inbox.ts`

- `storeEvent(envelope)`.
  - Resolves `orderId` by `Escrow.contractId`, else by a `DEPLOY` transaction's `contractId`.
  - Sets `IGNORED` at insert for another network, no order, `funded`, `milestone_approved`, `ttl_extended`, an unknown type
    or an unexpected shape.
  - Insert; a unique violation returns `"duplicate"`.
- `processEvent(id, { requestId })`.
  - Claims the row (`attempts` compare-and-set).
  - Coalesces. `Escrow.reconciledAt` ≥ `receivedAt` → `PROCESSED` with no call. Reconciled in the last 10 s → left
    `RECEIVED` for the tick. Otherwise → `reconcileOrder(orderId)` for every type. `updated` and `milestones_managed`
    alert only once the events read shows them (`research.md` §6, §7).
  - Ends `PROCESSED`, or `FAILED` with a stable `lastError` code: `EscrowServiceError.code`, `STELLAR_UNAVAILABLE` or
    `UNEXPECTED`.
- The route calls `after(() => processEvent(id, { requestId }))`. The scheduler calls it for left-over rows.

### Processing (#56) — `src/server/reconciliation.ts`

- `reconcileOrder(orderId, { requestId })` as the contract says. The webhook's type and `txHash` add nothing beyond
  choosing to run it, so out-of-order and duplicate events lead to the same reads.
- The adapter gains `readEscrowEvents(contractId, cursor)`, with a Zod schema from the live shape (`research.md` §4). Kinds
  not yet seen live (dispute, resolve, milestone status change, update, milestones managed, TTL) are captured in spike
  T014, on throwaway testnet escrows, before the mapping is written.
- Event kind → escrow step: `tw_fund` → `FUND`; `tw_release` (with `tw_ms_approve`, same tx) → `APPROVE_AND_RELEASE`;
  `tw_withdraw` → `WITHDRAW_EXCESS`; the rest from T014. A kind with no step is ignored, unless it is an update kind
  (alert).
- Before the outside-action check, the routine skips the events no stranger-proof rule needs: fundings and deposits (any
  actor, any token), TTL extensions, approvals alone, and actors that are not a role or platform address of the order.

### Money (#57) — `src/domain/money-movements.ts`, `src/lib/stellar-network.ts`

- `readTransactionEffects(hash)`: Horizon `/transactions/{hash}/effects?limit=200`, all pages, Zod.
- `movementsOf({ action, effects, order, platform, escrow })` (pure) → rows or `{ mismatch }`. It keeps **only
  `account_credited` effects in the order's asset** (`asset_code` + `asset_issuer`), sums them per recipient and maps them
  to kinds (`research.md` §3). It compares fees and net amounts with `calculateSettlement` of
  `src/domain/money.ts`. Tests: the T008 release and withdraw effects as fixtures give the exact rows; an unknown
  recipient → mismatch; a fee off by one stroop → mismatch; a credit of another asset in the same transaction → ignored.
- `confirmEscrowTransaction`, only for `APPROVE_AND_RELEASE`, `RESOLVE_DISPUTE` and `WITHDRAW_EXCESS`: it reads the effects
  **before** its DB transaction, then one `$transaction` does the conditional `CONFIRMED` update plus
  `createMany skipDuplicates`. Effects not readable yet → the transaction stays as is ("not yet", retried).
- **`DEPLOY` and `FUND` never read Horizon effects.** They write no payout rows (a deposit comes from the trail), so a
  Horizon outage cannot stop a deposit. A test proves it: the effects reader throws and a `FUND` still confirms.
- `depositRowsOf(trail, assetContractId)` (pure): keeps only entries whose `assetInfo.contractId` is the order's asset
  contract, as #50's `sellerDeposits` does; summed per `txHash`. Tests: a foreign token in the trail → no row, and a balanced
  order stays balanced. Written inside #50's `moveOrder` DB transaction for the verifying
  deposit (#50's `recheckDeposit` gains one argument path), and on their own by `reconcileOrder` for later deposits.
- Settled check: `isBalanced(rows)` (pure) at step 5 of the routine. It runs only when the trail was read completely and the
  on-chain balance in the order's asset is 0. A mismatch is alert-only.

### Scheduler (#58) — `src/app/api/cron/tick/route.ts`, `src/server/scheduler.ts`

- `runTick({ requestId, now, budgetMs: 25_000, batch: 25, twCalls: 30 })` runs the four steps of the contract and returns
  counts. It passes a per-run counter to the Trustless Work reads. The first `EscrowServiceError` of kind `rate_limited`
  stops every step that needs the key. `retryAfterSeconds`, or 60 s by default, is kept in module memory, and later ticks
  skip those steps until it ends.
- The orders query takes open orders first, then orders closed in the last 7 days that were not reconciled in the last hour
  (`research.md` §6, estimate included). Each queue rotates by order id from a cursor kept in module memory, so an order
  that never finishes well cannot starve the others; no migration.
- The per-run counter is `src/lib/trustless-work/call-meter.ts`: an `AsyncLocalStorage` meter that the adapter's fetch
  notes on each request and each `429`, so swallowed errors are counted too.
- Its steps are an array, so F-06 and F-07 add a step without editing the others.
- The route checks `CRON_SECRET` in constant time and logs `cron.tick` with the counts.
- `scripts/jobs-dev.ts` + `pnpm jobs:dev`: calls `http://localhost:3000/api/cron/tick` every 30 s with the secret from
  `.env`. It refuses a non-local URL and prints the counts only.

### Outside actions (#59) — `src/domain/outside-action.ts`, `src/server/integrity.ts`

- `classifyOutsideAction({ step, signer, order, platform, at, verifiers })` (pure) → `{ accept: OrderAction }`,
  `{ skip }` (stranger, deposit, TTL, approval) or `{ alert: code, hold: boolean }`. `hold` is true only for effects that
  move money or change a role, or come from our keys (`research.md` §7). This one rule is `OD-B19`.
  - The signer role comes from the frozen addresses and the platform addresses.
  - It uses `checkTransition` at `at` = ledger close time.
  - Only steps in `verifiers` can be accepted.
  - F-13 registers `FUND` (through `recheckDeposit`) and `DISPUTE` by a party (on-chain escrow reads disputed).
- `adoptTransaction(…)`: inserts the `CONFIRMED` row of `data-model.md`. A unique `txHash` race is re-read, not failed.
- `raiseIntegrityAlert`: an audit row, plus `holdAt`/`holdCode` (only if null) when `hold`, in one DB transaction.
- `scripts/orders-lift-hold.ts` + `pnpm orders:lift-hold <orderId> --reason <text>` clears the
  hold and writes a `HOLD_LIFTED` audit row (T047a, `OD-B20`).
- Guards: `moveOrder` refuses a held order (`409 ORDER_ON_HOLD`); `storeBuilt` refuses the same. `confirmEscrowTransaction`
  catches the refusal: the transaction and its money stay recorded and the order does not move.
- Runbook: `docs/guides/operations.md` §Integrity alerts.
  - Find alerts: `AuditLog` `INTEGRITY_ALERT`, or `Order.holdAt` not null.
  - Open the transaction in the explorer and compare it with the order and §5.
  - Contact the parties. Do not move the order by hand, and never edit `state`.
  - Record the outcome as an audit note. Lift the hold with the command only after
    the chain was checked (`OD-B20`).

### Tooling (#60) — `scripts/webhooks-test.ts`, docs

- `pnpm webhooks:test [--type escrow.deposited] [--contract C…] [--duplicate] [--bad-signature] [--old-timestamp]`.
  - It signs with the `.env` secret and posts to `http://localhost:3000/api/webhooks/trustless-work`, then prints only the
    status codes.
  - It refuses a non-local URL.
  - It signs with the app's `sign` (`src/lib/webhooks/standard-webhooks.ts`), loaded by `scripts/src-loader.mjs`. A
    shared bug cannot pass: the known-answer test pins that function to the published Standard Webhooks vector.
  - `--url` takes another local port; `--bad-signature` signs with a random key, `--old-timestamp` 10 minutes back.
- `setup.md` §5: the tunnel, the Backoffice steps, the path. §6: the commands now exist. Plus secret rotation (24 h, both
  signatures accepted) and recovery after an outage: the scheduler reconciles open orders and the last 7 days; a disabled
  endpoint is re-enabled in the Backoffice, and missed events are not replayed (TW-WH-7).

### Plug-ins

As [contracts/webhooks-api.md](contracts/webhooks-api.md) §Plug-in points. F-13 builds the routine, the maps (effects,
verifiers) and the tick steps array. It fills them only with `DEPLOY`, `FUND` and a party's `DISPUTE`. F-05, F-06 and F-07
each add their entries and their tick steps. Until they do, an outside effect of theirs raises `OUTSIDE_ACTION_UNVERIFIED`.

## Project Structure

```text
prisma/schema.prisma, prisma/migrations/<ts>_order_hold_escrow_reconciled/                                  (#59, used by #58)
src/lib/env/server-env-schema.ts, src/lib/env/server.ts, classes/webhooks-env.ts                            (#54, #58)
src/lib/webhooks/{standard-webhooks,read-limited-body,envelope.schema}.ts (+ tests)                          (#54)
src/app/api/webhooks/trustless-work/route.ts (+ test)                                                       (#54, #55)
src/server/webhook-inbox.ts (+ db test)                                                                     (#55)
src/lib/trustless-work/{client,schemas}.ts + fixtures/escrow-events-*.json                                  (#56)
src/server/reconciliation.ts (+ db test)                                                                    (#56, #59)
src/domain/money-movements.ts, src/lib/stellar-network.ts, src/lib/schemas/horizon.schema.ts + fixtures      (#57)
src/server/escrow-transactions.ts             # money rows in the confirming transaction; held order            (#57, #59)
src/server/deposit-verification.ts            # #50's file: deposit rows in its move                            (#57, after #50)
src/app/api/cron/tick/route.ts, src/server/scheduler.ts, scripts/jobs-dev.ts, package.json                  (#58)
src/domain/outside-action.ts, src/server/integrity.ts, src/server/order-transitions.ts, src/server/deposit.ts (#59)
scripts/webhooks-test.ts, package.json                                                                      (#60)
docs/guides/setup.md, docs/guides/operations.md, docs/engineering/escrow-integration.md §8 §10,
docs/engineering/data-model.md, docs/platforms/trustless-work.md §7, .env.example                           (each issue its part)
```

## E2E

[quickstart.md](quickstart.md). Part A: local, locally signed requests and the scheduler, against Trustless Work beta and
testnet reads. Part B: a real delivery through a tunnel, **needs a tunnel, not verified** until someone runs it (T052).

## Complexity Tracking

No constitution violations.

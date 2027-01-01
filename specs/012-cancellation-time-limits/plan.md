# Implementation Plan: Cancellation and time limits (F-06)

**Branch**: `012-cancellation-time-limits` | **Date**: 2027-01-01 | **Spec**: [`spec.md`](spec.md) | **Research**:
[`research.md`](research.md)

## Summary

Close orders fairly when someone cancels or time runs out. Every return of USDC goes through the escrow: the platform
wallet signs `dispute` (`CANCELLATION <orderId>`), the settlement resolver signs `resolve-dispute` with the whole balance
to the order's seller, and the order moves from its state straight to `CANCELLED`. The confirmation timeout is one
platform `dispute` (`CONFIRMATION_TIMEOUT <orderId>`) and moves the order to `IN_DISPUTE`. A new scheduler step,
`limits`, drives every timeout and every settlement to the end, also after a crash. The screens show the time left, warn
in the last 5 minutes, and say who or what cancelled an order.

Everything reuses F-04, F-05 and F-13: `storeBuilt` (with `serves`), `claimAndSend`, `platformSubmit`,
`confirmEscrowTransaction`, `reconcileOrder`, `confirmOpenSteps`, `returnExcess`, `movementsOf`, `moveOrder`; on screen
`TimeLeft`, `useTimeLeft` and `CopyRows`. `useSignature` is not needed: no party signs a transaction in F-06 (the
buyer's cancel is a declaration); the platform signs. No second pipeline, **no migration**, no
dependency.

| Decision | Value | Where |
| --- | --- | --- |
| `OD-B24` | 3 counted cancellations in 24 h → 24 h buyer pause, from the third's `settlementIntentAt` | `src/domain/buyer-pause.ts` |
| `OD-B25` | `PARTY_DISPUTE` from `IN_CUSTODY` is refused from the payment deadline on; buyer warned at 5:00 left | `src/domain/order-state-machine.ts`, `src/features/cancellation/` |
| `OD-B26` | Leftover and late funds on `CANCELLED` follow `MIN_EXCESS` 0.01 and `EXCESS_WATCH_DAYS` 7 | `src/domain/excess.ts`, `src/server/excess.ts` |
| Limits share | `LIMITS_CALLS` = 15 of the run's 30; closed share moved before events | `src/server/scheduler.ts`, research §7 |
| Declaration | "I have not sent any money to the seller for this order." version `v1` | `src/domain/cancellation.ts` |

## Technical Context

- **Stack**: Next.js 16 App Router, React 19, TypeScript strict, TanStack Query 5, zod 4, Prisma 7 + PostgreSQL,
  Vitest (happy-dom), pnpm 11.9. Read `node_modules/next/dist/docs/` before route code (AGENTS.md).
- **External**: Trustless Work beta, single-release v2 REST `dispute` and `resolve-dispute` (research §2); Stellar
  RPC and Horizon testnet. The platform signs both; no party signs anything in F-06 (the buyer's cancel is a declaration,
  not a transaction).
- **Re-checked facts**: research §2–§6, measured on testnet 2027-01-01 (full hashes there). No new Next.js API.
- **Testing**: unit tests co-located; db tests (`*.db.test.ts`) with a fake Trustless Work client and a fixed clock;
  route tests per actor; component tests with axe; E2E on testnet (quickstart).
- **Constraints**: the platform wallet key and the settlement resolver key are read only in
  `src/server/platform-signer.ts` and never logged. The escrow settings go all together (`server-env-schema.ts`, already
  true). The TW API key stays server-only.

## Constitution Check

| Principle | Result |
| --- | --- |
| I. Spec before code | Pass. Spec, plan and tasks before code; the three owner decisions are recorded (`decisions.md`, 2027-01-01). |
| II. Simplicity first | Pass. No migration, no dependency, no queue. One new scheduler step, one settlement driver, one route. |
| III. Verified, not assumed | Pass. Every money and time rule names its test (§Rules and tests); crash, concurrency and testnet runs are tasks. |
| IV. Surgical change | Pass. Extends the F-04, F-05 and F-13 functions in place. The only move of existing code is the closed share, before events (research §7). |
| V. Secure by default | Pass. The platform signs only a decoded, expected call to the seller's address; keys server-only; the declaration is stored, not trusted from the screen. |
| VI. Business rules are law | Pass. State table unchanged (business-context §5). BR-02, BR-08–BR-13, BR-16 v1.5.0 cited per task. Every move through `moveOrder`. |
| VII. Custody integrity | Pass. Funds move only by a landed, hash-confirmed transaction; money rows from Horizon effects; one `SUBMITTED` per order. |

## Design

### Shared first delivery (blocks #75–#78)

One developer, one PR. Files owned only here:

| File | Change |
| --- | --- |
| `src/lib/trustless-work/client.ts`, `schemas.ts`, `fixtures/` | `buildDispute({ contractId, signer, reason })` → `POST /escrow/single-release/v2/dispute`; `buildResolveDispute({ contractId, disputeResolver, distributions })` → `POST …/resolve-dispute`. The four new codes map to `EscrowServiceError` kinds (`ESCROW_NOT_IN_DISPUTE`, `ESCROW_ALREADY_RESOLVED`, `ESCROW_OPENED_FOR_DISPUTE_RESOLUTION`, `ESCROW_AMOUNTS_TO_TRANSFER_SHOULD_BE_POSITIVE`). |
| `src/domain/settlement.ts` (new) | Pure. `disputeReason(kind, orderId)`; `isPlatformDisputeInvocation(call, { contractId, platformAddress, reason })` = exactly `dispute_escrow(platform, reason)`; `isResolveToSellerInvocation(call, { contractId, resolverAddress, sellerAddress, amount, trustlessWorkAddress })` = exactly `resolve_dispute(resolver, twAddress, { seller: stroops })`, one entry, the exact balance. Argument 1 is pinned to the Trustless Work address measured (research §2). `nextSettlementStep(facts)`: from the rows and the chain, the one next step (`wait_builds`, `dispute`, `resolve`, `move`, `cancel_without_return` (only in `CREATED`), `unexpected_balance` (`IN_CUSTODY` with no escrow read or a balance below 0.01), `resolved_elsewhere` (resolved without our confirmed resolve), `party_dispute_wins`, `wait`). |
| `src/server/platform-signer.ts` | `PLATFORM_KEYS` gains `PLATFORM_WALLET_SECRET_KEY`; `hasSettlementKeys()` is true only when both keys parse. `platformSubmit` unchanged. |
| `src/domain/order-state-machine.ts` | A rule may limit its time to some states: `PARTY_DISPUTE` gets `time: "before deadline"` in `IN_CUSTODY` only (`OD-B25`); `BUYER_CANCELLATION` and `SELLER_CANCELLATION` get `time: "before deadline"` (FR-028). `actionsOf` follows. |
| `src/server/escrow-transactions.ts` | `applyStepEffect` for platform rows: a `DISPUTE` under a settlement intent → no move (FR-019); a `DISPUTE` in `PAYMENT_MARKED` without intent → `moveOrder(CONFIRMATION_TIMEOUT)` and one `Dispute` row (`openedByRole` `PLATFORM`, reason `CONFIRMATION_TIMEOUT`); a `RESOLVE_DISPUTE` by the resolver, proven by its hash and a chain read `resolved` (1 call, FR-018) → `movementsOf` rows (`RETURN_TO_SELLER` + both fees, from Horizon), then `moveOrder(<intent>)` when the order is not final yet (a late return on a `CANCELLED` order writes rows only). `partyOf` still refuses `PLATFORM` for party steps. The move's actor is the intent's starter (buyer, seller, or platform for the timeouts). `ORDER_ACTION_OF` needs no platform rows: they never go through `assertCanSubmit`. |
| `src/server/settlement-intent.ts` (new) | `acceptSettlement(orderId, action, actor, { declaration, now })` under the order lock: `checkTransition`, `ORDER_ON_HOLD`, `TRANSACTION_IN_FLIGHT` when a row is `SUBMITTED`, writes `settlementIntent`, `settlementIntentAt` and, for the buyer, the `CancellationDeclaration` (text version `v1`). Same action again → the same settlement (idempotent). Used by #75, #76 and #78. |
| `src/server/scheduler.ts` | New `limits` step after transactions with its own rotation cursor and share `LIMITS_CALLS` = 15; the closed share (`CLOSED_SHARE`) moves right after it, before events. `TickOperations` gains `advanceLimit(orderId)`, `dueLimits(now, { take, after, hasKeys })` → `{ due, needKeys }` and `hasSettlementKeys()`. Fakes in tests. |

### #75 Cancel before deposit — `src/server/cancellation.ts`, `src/app/api/orders/[id]/cancel/route.ts`

`cancelOrder(orderId, session, body)`: the buyer or the seller in `CREATED` (buyer with declaration).
`acceptSettlement` with `BUYER_CANCELLATION` or `SELLER_CANCELLATION`. Then, inline, when the order has no escrow and no
live `DEPLOY` build → `moveOrder` to `CANCELLED` at once (0 calls) and the offer gets its amount back (existing
`moveOrder` effect). Otherwise the answer is `202` with `isSettling: true` and the settlement runs in `limits`: it waits
until every `DEPLOY`/`FUND` build has expired (`expiresAt`, about 300 s), reads the balance, and returns it through #77
when it is ≥ 0.01; below that it moves to `CANCELLED` with no on-chain step (`OD-B26`). A `SUBMITTED` deposit refuses
the cancel (`409 TRANSACTION_IN_FLIGHT`). The seller's own send of a `BUILT` fund is refused by the lock
(`SETTLEMENT_PENDING`, existing `storeBuilt`/`claimAndSend` checks).

### #76 Cancel in custody with declaration — same files, plus `src/domain/buyer-pause.ts`, `src/server/orders.ts`

`cancelOrder` in `IN_CUSTODY`: buyer only, declaration required, before the payment deadline, not while a `MARK_PAID` is
`SUBMITTED` or `CONFIRMED` without its move (`confirmOpenSteps(orderId, "MARK_PAID")` first, FR-010). Missing settlement
keys → `503 SETTLEMENT_UNAVAILABLE` (FR-029). The settlement then runs through #77.

Buyer pause (`OD-B24`): `pausedUntil(cancellations, now)` pure: the counted rows are `OrderTransition`s to `CANCELLED`
with reason `BUYER_CANCELLATION` or `PAYMENT_TIMEOUT` on orders where the user is buyer and the history has
`IN_CUSTODY`; the time of each is the order's `settlementIntentAt`. Three within 24 h → until third + 24 h. `takeOffer`
refuses with `409 BUYER_PAUSED` before taking liquidity; `GET /api/me` returns `buyerPausedUntil` for the screen. One
query on indexed columns (`Order.buyerId`, `OrderTransition.orderId`), last 48 h only.

### #77 Return funds through the settlement resolver — `src/server/settlement.ts`, `src/server/excess.ts`

`advanceSettlement(orderId, { requestId, now })`: one step per call, re-derived every time from the rows and the chain
(`nextSettlementStep`), so a crash at any point resumes without repeating a landed step:

1. Held, or a row `SUBMITTED` → nothing (the transactions step confirms it by hash, no key).
2. `CREATED` with a live `DEPLOY`/`FUND` build → wait for its expiry.
3. Read the balance (1 call). A `CONFIRMED` `RESOLVE_DISPUTE` without its move → its effect is re-applied
   (`confirmEscrowTransaction`'s repair path, existing).
4. Read the escrow (1 call): released → nothing (a release won; reconciliation adopts it); disputed by a party with a send
   time before `settlementIntentAt` → `reconcileOrder` applies `PARTY_DISPUTE` and drops the intent (FR-020);
   resolved without our confirmed resolve → `resolved_elsewhere`: look for the landed resolve, else one integrity alert
   and a wait; balance < 0.01 (or no escrow) in `CREATED` → `moveOrder` without an on-chain step; the same in
   `IN_CUSTODY` → `unexpected_balance`: one integrity alert and a wait, never a move nor a signature.
5. Not disputed → `buildDispute` + `storeBuilt(DISPUTE, serves: the intent)` + `platformSubmit` with
   `isPlatformDisputeInvocation` (2 calls).
6. Disputed (ours, or a party's after the intent) → `buildResolveDispute` for the balance just read + `storeBuilt` +
   `platformSubmit` with `isResolveToSellerInvocation` (2 calls). A balance changed meanwhile fails on the network
   (`#17`) and the next visit builds again.
7. The resolve's effect (Shared) writes the money rows and moves the order.

Late and leftover funds (`OD-B26`): `shouldReturnExcess` accepts `CANCELLED` as well as `COMPLETED`. `returnExcess` on a
`CANCELLED` order: when the escrow reads resolved → `withdraw-remaining-funds` (existing path, new precondition: a
`CONFIRMED` `RESOLVE_DISPUTE` or a resolved escrow instead of the release); when never disputed → one
step per hourly visit through the same `advanceSettlement` steps 5–6 (dispute, then resolve). Rows: `EXCESS_TO_SELLER`
for a withdraw (existing), `RETURN_TO_SELLER` for a resolve (`movementsOf`); `excessFromRows` counts both. `excessText` tells
the seller the rule covers cancelled orders too.

### #78 Time limits — `src/server/time-limits.ts`

`dueLimits(now, { take, after, hasKeys })` → `{ due, needKeys }`: orders not held, not final, with `settlementIntent`
set, or past their state's deadline (`CREATED`/`depositDeadlineAt`, `IN_CUSTODY`/`paymentDeadlineAt`,
`PAYMENT_MARKED`/`confirmationDeadlineAt`), in id rotation after `after`; `CREATED` without an escrow included (they are
not in the open queue). Without the keys (`hasKeys` false) only orders with no escrow are returned; `needKeys` counts the
due orders left out. Existing deadline indexes.

`advanceLimit(orderId)`: with an intent → `advanceSettlement`. Otherwise by state:

- `CREATED`: confirm every sent `FUND` by hash (FR-022); none open → `acceptSettlement(DEPOSIT_TIMEOUT, platform)`, then
  the #75 path.
- `IN_CUSTODY`: `confirmOpenSteps(orderId, "MARK_PAID")`; the escrow reads `payment_marked` not judged yet → wait
  (reconciliation judges it by its send time); else `acceptSettlement(PAYMENT_TIMEOUT, platform)` then `advanceSettlement`.
  A party dispute with a send time at or after the deadline is refused by the state machine and alerted without a hold
  (existing outside-action path, `OD-B25`).
- `PAYMENT_MARKED`: `confirmOpenSteps(orderId, "APPROVE_AND_RELEASE")`; released → nothing; disputed → reconcile (no own
  dispute); else `buildDispute(CONFIRMATION_TIMEOUT)` + `platformSubmit`. The Shared effect moves it to `IN_DISPUTE`.

Missing keys → only deposit timeouts with no escrow start (no key, no call); the others are put off with one
`cron.limits_off` log per run (FR-029). A send refused for lack of XLM stays
`SUBMITTED` until the network ends it, then is rebuilt; logged `settlement.no_xlm`.

### #79 Screens — `src/features/cancellation/` (new), `src/features/orders/`, `src/features/payment/`

- `CancelDialog` (Base UI dialog from `src/components/ui/`): the buyer's unchecked checkbox with the `v1` text; send
  disabled until ticked; the fee lines from the order's percentages and `estimatedNetAmount` style helpers; with nothing
  deposited, "No funds move." Calls `POST …/cancel`; errors through the existing error text helper.
- `DeadlineNotice`: wraps `TimeLeft`/`useTimeLeft`; consequence text per state and role (FR-033); one `aria-live="polite"`
  region that changes only twice per deadline (at 5:00 and at 0). The buyer's custody warning of FR-042 sits above
  *I have paid* in `mark-paid-flow.tsx`.
- `describeStep` (`order-text.ts`): *Returning funds* while `isSettling`; cancelled texts from the last transition's
  reason and actor (FR-036); amounts and fees from the money rows already in `OrderDetail` history, with `CopyRows` for
  the transaction hashes. `ACTIONS` drops "Not built yet: feature F-06" for cancel.
- Accept page: `buyerPausedUntil` from `useMe` → the pause text in local time; the accept button disabled.

## Rules and tests

Each money and time rule, and the test that fails without it:

| Rule | Test |
| --- | --- |
| Resolve pays only the seller, the exact balance, only `resolve_dispute` | `src/domain/settlement.test.ts` "refuses another address / amount / function / extra entry" (SC-005) |
| Dispute only `dispute_escrow(platform, reason)` | same file, "refuses another signer / reason / contract" |
| Fees rounded down, seller gets the rest, rows add up | `src/server/escrow-transactions.db.test.ts` "resolve effect writes RETURN_TO_SELLER + fees = balance" with the E1 numbers (1.2440206) |
| Cancel in `CREATED` free, seller or buyer with declaration | `src/server/cancellation.db.test.ts` per actor |
| Seller never cancels in custody | `cancellation.db.test.ts` "seller in IN_CUSTODY → 403"; `src/app/api/orders/[id]/cancel/route.test.ts` |
| Declaration required | `order-state-machine.test.ts` + route test without it (SC-006) |
| Every action refused from its deadline | `order-state-machine.test.ts` at deadline −1 ms, =, +1 ms for cancel and `PARTY_DISPUTE` in `IN_CUSTODY`; `PAYMENT_MARKED` dispute without time rule |
| Wallet dispute after the payment deadline → alert, no hold, order cancelled | `src/server/reconciliation.db.test.ts` "late party dispute is refused" |
| Party dispute before the intent wins | `src/server/settlement.db.test.ts` "party dispute before intent → IN_DISPUTE, intent cleared" |
| Partial < 0.01 → `CANCELLED` without return | `settlement.db.test.ts` "0.005 balance" |
| Late deposit on `CANCELLED` ≥ 0.01 within 7 days returned | `src/domain/excess.test.ts` (CANCELLED, 7 days + 1 ms) and `src/server/excess.db.test.ts` (resolved → withdraw; never disputed → dispute then resolve) |
| Deposit sent before the deadline counts | `src/server/time-limits.db.test.ts` "FUND submitted before, confirmed after → IN_CUSTODY" |
| Notice sent before the payment deadline counts | `time-limits.db.test.ts` "MARK_PAID submitted before → PAYMENT_MARKED" |
| Release sent before the confirmation deadline wins | `time-limits.db.test.ts` "APPROVE_AND_RELEASE submitted before → COMPLETED" |
| Time never moves `PAYMENT_MARKED` to a final state, nor `IN_DISPUTE`, nor a held order | `time-limits.db.test.ts` fixed-clock sweep (SC-002) |
| Actor `platform` on every timeout | `time-limits.db.test.ts` history check |
| Buyer pause: 3 in 24 h, until third + 24 h; `CREATED`, seller and deposit-timeout cancellations never count | `src/domain/buyer-pause.test.ts`; `src/server/orders.db.test.ts` refusal at −1 s, acceptance at the end (SC-008) |
| Budget: ≤ 30 calls, limits ≤ 15, closed share and its return always fit | `src/server/scheduler.test.ts` worst-case run = 27 (research §7) |
| Bound: decided at the first tick after the deadline, `CANCELLED` by the 5th, `IN_DISPUTE` by the 4th | `scheduler.db.test.ts` fake clock, 3 due orders |
| Crash after every step | `settlement.db.test.ts` "crash after intent / dispute BUILT / SUBMITTED / CONFIRMED / resolve BUILT / SUBMITTED / CONFIRMED without move" (SC-004) |
| Two scheduler runs at once | `scheduler.db.test.ts` "two runs in parallel: one dispute, one resolve, one transition" |
| Buyer warning at 5:00, not at 5:01, never for the seller | `src/features/payment/ui/mark-paid-flow.test.tsx` (FR-042) |
| Live region fires at most twice | `src/features/cancellation/ui/deadline-notice.test.tsx` (SC-007) |

## Issue order and dependencies

```
Shared (T001–T010) ─┬─> #75 (T011–T015) ─> #76 (T016–T022) ──┐
                    └─> #77 (T023–T030) ─> #78 (T031–T037) ───┴─> #74 epic checks (T045–T047)
#79 (T038–T044): starts on day 1 against the contract; wiring after the #75/#76 route
```

- Dev A: Shared, then #77, then #78.
- Dev B: #75, then #76 (same files, in sequence; both need Shared; their custody E2E needs #77).
- Dev C: #79 from day 1 (component tests against `contracts/cancellation-api.md` fixtures), wiring last.

Shared files are edited only in the Shared delivery: `client.ts`, `schemas.ts`, `platform-signer.ts`,
`order-state-machine.ts`, `escrow-transactions.ts`, `scheduler.ts`, `settlement-intent.ts`, `domain/settlement.ts`.
`cancellation.ts` and its route belong to #75 and #76 (one dev, in sequence). `excess.ts` (server and domain) belongs
to #77. No two parallel issues edit the same file.

## Project Structure

```
src/lib/trustless-work/client.ts, schemas.ts, fixtures/   Shared: buildDispute, buildResolveDispute
src/domain/settlement.ts (+ test)                         Shared: expected calls, next step
src/domain/order-state-machine.ts                          Shared: time rule per state
src/server/platform-signer.ts                              Shared: platform wallet key
src/server/escrow-transactions.ts                          Shared: platform dispute and resolve effects
src/server/settlement-intent.ts (+ db test)                Shared: acceptSettlement
src/server/scheduler.ts                                    Shared: limits step, closed share order
src/server/cancellation.ts (+ db test)                     #75, #76
src/app/api/orders/[id]/cancel/route.ts (+ test)           #75, #76
src/domain/buyer-pause.ts (+ test), src/server/orders.ts, src/app/api/me/route.ts   #76
src/server/settlement.ts (+ db test)                       #77
src/domain/excess.ts, src/server/excess.ts                 #77 (OD-B26)
src/server/time-limits.ts (+ db test)                      #78
src/features/cancellation/**                               #79
src/features/orders/utils/order-text.ts, ui/next-step.tsx, views/accept-offer-view.tsx   #79
src/features/payment/ui/mark-paid-flow.tsx                 #79 (FR-042)
src/features/custody/utils/deposit-text.ts                 #77 (excess text)
docs/                                                      decisions, business-context v1.5.0 (this branch)
```

## E2E

Testnet, two browsers, quickstart §2 and §3. Each ending once: seller cancel in `CREATED`; buyer cancel in `CREATED`
with 0.03 deposited; 0.005 deposited; buyer cancel in custody; deposit timeout with none and with a partial deposit;
payment timeout; confirmation timeout; a wallet dispute after the payment deadline; a late 0.02 deposit on a `CANCELLED`
order (resolved, and never disputed). Record every hash in the report.

## Complexity Tracking

| Item | Why | Simpler option rejected |
| --- | --- | --- |
| Closed share moved before events | The F-06 bound must hold with #71's share (coordinator, research §7) | Capping events: a new limit on an existing step |
| Pin of the Trustless Work address in the new checks | A build that sends the fees elsewhere must not be signed | Leaving it open as the withdraw check does (follow-up for the withdraw check, not in scope) |

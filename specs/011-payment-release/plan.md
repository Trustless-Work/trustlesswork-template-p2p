# Implementation Plan: Payment, chat and release (F-05)

**Branch**: `011-payment-release` | **Date**: 2026-12-25 | **Spec**: [spec.md](spec.md)

## Summary

Finish the happy path on top of F-04 and F-13, with no new pipeline and no migration:

- a buyer-only route for the frozen payment details (#68);
- two new actions in the existing transaction pipeline: `MARK_PAID` by the buyer (#69) and `APPROVE_AND_RELEASE` by the
  seller (#70). Both are confirmed by `confirmEscrowTransaction` / `reconcileOrder` and verified on the chain;
- a server-signed `WITHDRAW_EXCESS` run by F-13's scheduler (#71);
- a polled text chat (#72);
- the order-room screens for each state and role (#73).

Decisions of the owner, 2026-12-25 (options in `research.md` §9):

| Decision | Value |
| --- | --- |
| `OD-B21` | The details are visible while the order is open |
| `OD-B22` | Minimum excess 0.01 |
| `OD-B23` | Watch for 7 days |

Each one is one constant.

## Technical Context

- **Stack**: Next.js 16 App Router, React 19, TypeScript strict, TanStack Query 5, zod 4, Prisma 7 + PostgreSQL,
  Vitest (happy-dom), pnpm 11.9. Read `node_modules/next/dist/docs/` before route code (AGENTS.md).
- **External**: Trustless Work beta, single-release v2 REST (the SDK's release goes to multi-release, TW-SDK-4); Stellar
  RPC and Horizon testnet; Cavos `signXdr` in the browser.
- **Re-checked facts**: `research.md` §2 (endpoints, signers, fees). Cavos signing is unchanged from F-04
  (`docs/platforms/cavos.md`). No new Next.js API is used: route handlers, `after()` and server components are already
  in the repo.
- **Testing**: unit tests co-located; db tests (`*.db.test.ts`); route tests per actor; E2E on testnet with two
  browsers.
- **Constraints**: payment details, chat text and XDR are never logged (`src/lib/redact.ts`). The settlement resolver
  key is used only in `src/server/platform-signer.ts`.

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass. Spec, plan and tasks before code; the three owner questions are decided. |
| II. Simplicity first | Pass. No migration, no dependency, no queue. Polling, not sockets. One new code path (server signing), reused by F-06. |
| III. Verified, not assumed | Pass. Every task lists the test that fails without it; testnet facts to measure in `research.md` §6. |
| IV. Surgical change | Pass. Extends the F-04 and F-13 functions in place; no rewrite. |
| V. Secure by default | Pass. Buyer-only details, audited first reveal, resolver key server-only, chat rendered as text. |
| VI. Business rules are law | Pass. State table unchanged; every move through `moveOrder`; BR-01, BR-02, BR-04, BR-05, BR-06 cited. |
| VII. Custody integrity | Pass. Nothing moves funds without the chain showing it; outside actions verified; the excess only to the seller. |

## Design

### #68 Payment details — `src/server/payment-details.ts`, `src/app/api/orders/[id]/payment-details/route.ts`

- `GET /api/orders/[id]/payment-details` (contract §1):
  - The buyer may read it when `state ∈ DETAILS_STATES` (default `IN_CUSTODY`, `PAYMENT_MARKED`, `IN_DISPUTE`;
    `OD-B21`). Otherwise `409 ORDER_STATE_NOT_ALLOWED`.
  - The seller may read it in any state but `CREATED` (`409 ORDER_STATE_NOT_ALLOWED` there): it is their own copy, and
    it shows which account the buyer received. Nobody gets the details before the deposit (FR-002, SC-005).
  - Anyone else gets `404 ORDER_NOT_FOUND`.
- It decrypts `paymentDetailsCiphertext` and returns the method, the account fields, the fiat amount, the reference
  and `paymentDeadlineAt`.
- `paymentReference(id)` (`src/domain/payment-details.ts`): the last 8 hex characters of the id, upper case, as
  `XXXX-XXXX`. These are the random bits of uuid v7; the first characters are a timestamp shared by orders created within
  about 65 s (`research.md` §5, with the collision odds).
- First reveal: under `SELECT … FOR UPDATE` on the order, insert `AuditLog` `payment_details.reveal` if none exists for
  this order and buyer. The metadata holds only `orderId`.
- Headers: `Cache-Control: no-store`.

### #69 Mark as paid — the F-04 pipeline plus an adapter build

- **Adapter** (`src/lib/trustless-work/client.ts`): `buildChangeMilestoneStatus({ contractId, signer, status, evidence? })`
  → `BuiltTransaction`, on the single-release v2 REST path, with zod schemas and fixture tests.
- **Prepare** `POST /api/orders/[id]/payment-notice` (`src/server/payment-notice.ts`):
  - Only the buyer, in `IN_CUSTODY`, before `paymentDeadlineAt`, and not held.
  - Builds through `storeBuilt` (`MARK_PAID`, signer buyer). The evidence is `p2p-evidence:<id>` of the buyer's latest
    `PAYMENT_RECEIPT`, or none.
  - Returns the same `BuiltTransaction` while it is valid, like the deposit (idempotent).
- **Submit** and **confirm**: the existing routes. `ORDER_ACTION_OF` gains `MARK_PAID: "PAYMENT_NOTICE"`, so the
  submit check uses `checkTransition` with the time of sending (FR-031).
- **Effect** in `confirmEscrowTransaction`: a `CONFIRMED` `MARK_PAID` is proven by its own hash (`research.md` §3);
  no state read. Then `moveOrder(PAYMENT_NOTICE, escrowTransactionId)`, which sets `confirmationDeadlineAt` (+60 min).
  - If `moveOrder` refuses because of a hold, a transient error, or a state that an earlier unapplied step explains, the
    transaction stays `CONFIRMED` with its effect pending (FR-036). There is no alert for the app's own transaction.
  - Nothing in `settle` re-opens it. The repair step of `reconcileOrder` (F-13 #59 T046, a dependency) applies it later
    from a webhook or the scheduler (FR-037).
- **For F-06**: `confirmOpenSteps(orderId, action)` confirms any `SUBMITTED` transaction of that action before a
  timeout acts: `MARK_PAID` before the payment timeout, `APPROVE_AND_RELEASE` before the confirmation timeout (FR-035).
  It is the deposit timeout's rule, generalised.

### #70 Confirm and release

- **Adapter**: `buildApproveAndRelease({ contractId, signer, milestoneIndexes: [0] })` on the REST single-release path.
- **Prepare** `POST /api/orders/[id]/release` (`src/server/release.ts`): only the seller, in `PAYMENT_MARKED`, before
  `confirmationDeadlineAt` (`DEADLINE_PASSED` after it), not held. Builds `APPROVE_AND_RELEASE`. The submit route
  refuses a send after the deadline through the same `checkTransition`.
- **Submit** and **confirm**: the existing routes; `ORDER_ACTION_OF` gains `APPROVE_AND_RELEASE: "SELLER_CONFIRMATION"`.
- **Effect**: proven by its own hash, then `verifyRelease` reads the chain (`released` and the seller's approval, both
  facts that only ever become true) → `payoutRowsOf` (already there, F-13 #57) → `moveOrder(SELLER_CONFIRMATION, money)`
  → `COMPLETED`. A pending effect (Horizon effects not ingested, a hold) is applied later by the same repair step
  (FR-037).
- `ESCROW_ALREADY_RELEASED` from `send-transaction` keeps the row `SUBMITTED` with the code (F-04 §6 step 4). Confirm by
  hash then decides:
  - if this transaction landed, it is `CONFIRMED`;
  - if another one released the escrow, ours ends `EXPIRED` after `maxTime`, and `reconcileOrder` adopts the real
    release as an outside action (§ Verified steps).

  Either way the order ends `COMPLETED` (FR-016).

### Verified steps — `src/domain/outside-action.ts`, `src/server/integrity.ts`

- `F13_VERIFIED_STEPS` (name kept, no churn in F-13 callers) becomes `{ "DISPUTE", "MARK_PAID", "APPROVE_AND_RELEASE" }`.
- Verify the effect of the step itself, never the absence of later steps (`research.md` §3):
  - `isMarkPaidInvocation(invocation, order)`: a successful transaction calling `change_milestone_status` on the order's
    contract, index 0 → `payment_marked`, source = buyer. There is no state read: the status can change again later.
  - `isReleaseVerified(invocation, onChain, order)`: a successful `approve_and_release_milestones` `[0]` with source =
    seller, plus `released` and the seller in `milestones[0].approvals.approvedBy`, which only ever become true.
- `readLandedInvocation(txHash)` (`src/lib/stellar-network.ts`): the contract, function, arguments and source,
  decoded from the RPC `getTransaction` envelope. For app-built transactions the hash already proves them.
- `integrity.ts` dispatches each step to its verifier, like `verifyPartyDispute`.
- **Ledger order** (FR-036): `reconcileOrder` reads the events first, then applies every provable step (own pending
  effects and verified outside actions) sorted by `ledgerSeq`. The timing rule is unchanged: `checkTransition` with
  `submittedAt` or the ledger close time.
- This edits `reconcileOrder` next to #59's repair step (T046): built after it, on top of it.

### #71 Excess — `src/server/excess.ts`, `src/server/platform-signer.ts`, scheduler step

- **When it runs**: in the hourly reconciliation of closed orders that F-13 #58 already plans. That query takes orders
  closed in the last 7 days (`EXCESS_WATCH_DAYS`, `OD-B23`) that were not reconciled in the last hour, not on every tick
  (cost in `research.md` §7).
- `returnExcess(orderId, { requestId })`, idempotent. It acts only when:
  - the order is `COMPLETED` with an applied `APPROVE_AND_RELEASE`, and it is not held;
  - there is no open `WITHDRAW_EXCESS`;
  - the excess **from the database** is at least `MIN_EXCESS = 0.01` (`OD-B22`): Σ `DEPOSIT` − Σ payouts, excess
    returns and fees. This costs 0 Trustless Work calls; `reconcileOrder` step 4 has just recorded any late deposit.

  Only then does it read `readOnChainBalance` (1 call) and check that the escrow reads `released`. It builds
  `withdraw-remaining-funds` (1 call) with the whole balance to `order.sellerAddress`, the only address ever used, and
  `platformSubmit(txId)` signs and sends it.
- `platform-signer.ts` `platformSubmit(txId)`:
  - loads a `BUILT` row whose signer is a platform key;
  - signs with the matching server key;
  - claims it with the same write-ahead and send as `submitEscrowTransaction` (shared internal function, extracted,
    not copied).
- Confirmation: `confirmEscrowTransaction` → `payoutRowsOf(WITHDRAW_EXCESS)` → `EXCESS_TO_SELLER`, `PROTOCOL_FEE` and
  `PLATFORM_FEE` rows. No state change.
- **Depends on #58.** Until it merges, #71 builds everything but the hook into the closed-order run.

### #72 Chat — `src/server/chat.ts`, `src/app/api/orders/[id]/messages/route.ts`, `src/features/chat/`

- `GET` with no cursor returns the latest 50; `before=<id>` returns older pages and `after=<id>` returns new messages
  (the poll). Each page is oldest first; `POST { body }`. Contract §4. Keyset on `(createdAt, id)` with the existing
  index `(orderId, createdAt)`.
- Text is cleaned with the existing `toPlainText` / `findTextProblem` (`src/domain/plain-text.ts`), as evidence and
  display names already do.
- Frequency limit: under the order lock, count the author's messages of the last 60 s; at 10 or more → `429
  CHAT_RATE_LIMITED` with `retryAfterSeconds`.
- Access:
  - the parties read in any state, and write unless the order is `COMPLETED` or `CANCELLED`;
  - the arbiter reads only in `IN_DISPUTE`;
  - anyone else gets `404`.
- UI:
  - React text nodes only; no `dangerouslySetInnerHTML`, no linkify; `white-space: pre-wrap`; `overflow-wrap: anywhere`.
  - Polling with `refetchInterval` 5 s, paused while the tab is hidden.
  - An `aria-live="polite"` region announces "New message from {name}".

### #73 Screens — `src/features/payment/`, `src/features/orders/ui/next-step.tsx`

- `PaymentDetailsCard`: buyer, `IN_CUSTODY`; copy buttons, countdown from `paymentDeadlineAt`.
- `MarkPaidFlow`: the optional receipt (the existing `EvidenceUploader`, context `PAYMENT_RECEIPT`), then the signature
  steps (reuse `useApprove` of `src/features/custody/hooks/`).
- `ReleaseFlow`: the warning (BR-05, BR-06), the receipts list, the signature steps.
- `SellerWaiting` shows which account the buyer received (`OD-B09`).
- `TradeResult`: gross, fees and net from `MoneyMovement`, and transaction links.
- `next-step.tsx` maps state × role to exactly one primary action (app-flow §5).
- Design system: `docs/design/ui-style-guide.md`, `brandbook.md`; nothing invented.

## Project Structure

```
src/lib/trustless-work/client.ts           + 3 builds (#69, #70, #71)
src/domain/outside-action.ts               F13_VERIFIED_STEPS + 2 verifiers
src/server/payment-details.ts              #68
src/server/payment-notice.ts               #69
src/server/release.ts                      #70
src/server/excess.ts, platform-signer.ts   #71
src/server/chat.ts                         #72
src/server/escrow-transactions.ts          ORDER_ACTION_OF, effects of MARK_PAID / APPROVE_AND_RELEASE
src/server/integrity.ts                    verifier dispatch
src/server/scheduler.ts                    excess step (after #58)
src/app/api/orders/[id]/payment-details|payment-notice|release|messages/route.ts
src/features/payment/                      cards, flows, result (#73)
src/features/chat/                         chat panel (#72)
src/features/orders/ui/next-step.tsx       one primary action per state × role
docs/                                      escrow-integration §5 and §6, app-flow §5, data-model §3, decisions
```

## E2E

`quickstart.md`: two browsers, real Cavos sign-in, Trustless Work beta, testnet. A full trade from offer to `COMPLETED`.
A second order with 105 deposited for 100. The data is named `e2e-payment-release`.

## Complexity Tracking

| Addition | Why | Simpler option rejected |
| --- | --- | --- |
| `platform-signer.ts` | The settlement resolver must sign the excess return, and F-06 needs the same thing | Signing inside `excess.ts` would duplicate the claim and send logic |

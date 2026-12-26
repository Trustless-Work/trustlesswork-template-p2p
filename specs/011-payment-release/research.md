# Research: Payment, chat and release (F-05)

Facts re-checked on 2026-12-25 against `docs/platforms/trustless-work.md` (TW-*), the code on `develop` 3d1f413 and
the F-04 and F-13 specs. Nothing here was measured again on testnet; §6 lists what the E2E must measure.

## 1. What already exists (reused, not rebuilt)

| Piece | Where | F-05 use |
| --- | --- | --- |
| Build, write-ahead, send, confirm by hash | `src/server/escrow-transactions.ts` (`storeBuilt`, `submitEscrowTransaction`, `confirmEscrowTransaction`) | Every F-05 transaction |
| Submit and confirm routes | `src/app/api/orders/[id]/escrow-transactions/[txId]/{submit,confirm}` | Mark paid and release, unchanged |
| Action map of the submit route | `ORDER_ACTION_OF` (only `DEPLOY`, `FUND` today) | Gains `MARK_PAID` → `PAYMENT_NOTICE`, `APPROVE_AND_RELEASE` → `SELLER_CONFIRMATION` |
| State rules | `src/domain/order-state-machine.ts` (`PAYMENT_NOTICE`, `SELLER_CONFIRMATION`, `CONFIRMATION_WINDOW_MINUTES = 60`) | Unchanged |
| "Counts by the time it was sent" | `moveOrder` takes the confirmed transaction's `submittedAt` as `at`; an adopted outside action stores the ledger close time there (`adoptTransaction`) | FR-031 needs no new code, only tests per step |
| Hold refusal | `storeBuilt`, `submitEscrowTransaction`, `moveOrder` → `409 ORDER_ON_HOLD` | FR-034 |
| Money rows of a payout | `payoutRowsOf` in `escrow-transactions.ts` + `src/domain/money-movements.ts` (`APPROVE_AND_RELEASE`, `WITHDRAW_EXCESS`) | FR-015, FR-019 |
| One routine for webhook and scheduler | `reconcileOrder` (`src/server/reconciliation.ts`) | Confirms F-05 transactions; adopts outside actions |
| Outside-action classifier | `src/domain/outside-action.ts` (`F13_VERIFIED_STEPS` = `{DISPUTE}`) | F-05 adds `MARK_PAID`, `APPROVE_AND_RELEASE` (same set, name kept) |
| Receipt evidence | F-14: buyer, `PAYMENT_RECEIPT`, `IN_CUSTODY`, files and bank references | The optional receipt of *I have paid* |
| Schema | `EscrowAction` has `MARK_PAID`, `APPROVE_AND_RELEASE`, `WITHDRAW_EXCESS`; `ChatMessage` table; money kinds | **No migration** |

Missing today: adapter builds for the three calls (§2), server-side signing with the settlement resolver key (§4),
the scheduler route (#58, open in F-13), and the chat and payment-details routes.

## 2. Trustless Work calls

| Step | Endpoint | Signer | Payload | Fact |
| --- | --- | --- | --- | --- |
| Mark paid | `POST /escrow/single-release/v2/change-milestone-status` | buyer (`serviceProviders` = `[buyer]`, `escrow-config.ts`) | `contractId`, `updates: [{ index: 0, newStatus: "payment_marked", newEvidence? }]` | Status is a signal, never an approval (TW-LC-2). `newEvidence` is kept if absent. |
| Release | `POST /escrow/single-release/v2/approve-and-release-milestones` | seller (in `approvers` and `releaseSigners`) | `contractId`, `signer`, `milestoneIndexes: [0]` | Atomic. The SDK always calls the multi-release path (TW-SDK-4), so the adapter calls REST directly, as for deploy and fund. Errors: `ESCROW_ALREADY_RELEASED` 409, `ESCROW_SIGNER_MUST_BE_APPROVER_AND_RELEASE_SIGNER` 403, `ESCROW_NOT_COMPLETED`. |
| Excess | `POST /escrow/single-release/v2/withdraw-remaining-funds` | settlement resolver (`disputeResolvers[1]`) | `contractId`, `distributions: [{ address: seller, amount: balance }]` | Only after release or resolution, blocked while disputed; sum = remaining balance; both fees are deducted (TW-FEE-3, measured 2026-12-24). |

Fees are rounded down per fee in stroops and the receiver gets the remainder (TW-FEE-5), so any positive amount leaves
the receiver more than 0. What makes a small return not worth it is the XLM network fee the settlement resolver pays,
and repeated dust (§9, `OD-B22`).

## 3. Chain verifiers (FR-033, FR-036, FR-037)

**Rule: verify the effect of the step itself, never the absence of later steps.** A first draft required
`!released && !isDisputed` for the notice. That check fails for good once a dispute or a release lands before the
platform reads the notice. The order would then stay in `IN_CUSTODY`, and a later valid release would look like
`OUTSIDE_ACTION_NOT_ALLOWED` with a hold.

Each step is proven by facts that cannot stop being true:

| Step | App-built transaction | Outside action (from a wallet) | Chain-authoritative read (OD-T11) |
| --- | --- | --- | --- |
| `MARK_PAID` | Found successful by its hash. The hash commits to the envelope the server built and checked: `change_milestone_status` on the order's contract, index 0 → `payment_marked`, source = buyer | `readLandedInvocation(txHash)` decodes the RPC `getTransaction` envelope: same contract, function, index, status and source, and the transaction succeeded | None: the status can be changed again later, so the current status proves nothing about this transaction |
| `APPROVE_AND_RELEASE` | Found successful by its hash (`approve_and_release_milestones` `[0]`, source = seller) | Decoded the same way | `released === true` and the seller in `milestones[0].approvals.approvedBy`. Both only ever become true; no later step can undo them |

Then:

- **Ledger order.** `reconcileOrder` reads the events first, then applies every step it can prove (own `CONFIRMED`
  transactions with pending effects, and verified outside actions), sorted by `ledgerSeq`. A notice at ledger L1 and a
  dispute at L2, both landed before the first read, give `PAYMENT_MARKED` and then `IN_DISPUTE`, both in the history.
- **The page's confirm** applies its own step directly when the step's state rule passes. If the rule fails only
  because of the state (an earlier outside step is not applied yet), the effect stays pending (FR-036), with no alert,
  and the next `reconcileOrder` applies both in ledger order.
- **Timing** is unchanged: `checkTransition` with `submittedAt` (app-built) or the ledger close time (adopted).

**What retries a pending effect today (FR-037).**

- `settle` marks a transaction `CONFIRMED` as soon as the network shows it. `confirmEscrowTransaction` re-applies the
  effect on every call, but `reconcileOrder` steps 1–2 only call it for `BUILT` and `SUBMITTED` rows and for a
  `CONFIRMED` deploy without its `Escrow`.
- So a `CONFIRMED` `MARK_PAID` or `APPROVE_AND_RELEASE` whose effect failed (a hold, a read error, Horizon effects not
  ingested yet, an earlier step pending) is retried only by the page's confirm calls. Nothing retries it with no page
  open.
- **Dependency:** the general repair that the #59 dev is adding inside `reconcileOrder` (F-13 #59, T046) re-applies the
  effect of every `CONFIRMED` transaction that is not applied yet. F-05 relies on it and adds one db test per step: a
  `CONFIRMED` `MARK_PAID` with no transition, and a `CONFIRMED` `APPROVE_AND_RELEASE` with no transition, are applied by a
  scheduler run with no page open.
- "Applied" = an `OrderTransition` with that `escrowTransactionId` (for a release, also its money rows, or its
  `MONEY_MISMATCH` alert when the effects do not match).

`RESOLVE_DISPUTE` stays unverified until F-07.

## 4. Server-signed excess return

The settlement resolver key is a server secret (`SETTLEMENT_RESOLVER_SECRET_KEY`, OD-T04, OD-T15). The return:

1. Built by the adapter, stored with `storeBuilt` (`WITHDRAW_EXCESS`, `signerRole` `PLATFORM`, `signerAddress` = the
   resolver, `requestedById` null).
2. Signed on the server with that key, never sent to a browser, never logged.
3. Sent with the same write-ahead claim as the submit route (one `SUBMITTED` per order, the partial unique index).
4. Confirmed by `confirmEscrowTransaction` (money rows `EXCESS_TO_SELLER` + fees) from the scheduler or a webhook.

This is the only new code path, and it is a different entry into the same functions, not a second pipeline. F-06 will
reuse it for the platform-signed dispute and resolve of cancellations.

## 5. Payment details and the reference

`Order.paymentDetailsCiphertext` is the frozen copy written at order creation (F-03, BR-07), encrypted with
`DATA_ENCRYPTION_KEY`. `src/server/orders.ts` only writes it (`copyDetailsForOrder`); no route reads it yet ("Never with
payment details: F-05 reveals them"). F-05 adds a buyer route that decrypts it only for the buyer from `IN_CUSTODY`. The
first reveal is an `AuditLog` row (`payment_details.reveal`, `SUCCESS`, no details in metadata), written under the order
lock only if none exists, so two tabs write one.

**Reference.** Order ids are `uuid(7)` (`prisma/schema.prisma`). In RFC 9562 the first 48 bits are a millisecond
timestamp, so the first 8 hex characters change only every 2^16 ms ≈ 65 s. In the local database 36 orders share 10
prefixes, and both orders of the F-04 Part A run start with `01a2aa36`. The last 62 bits (`rand_b`) are random.

- The reference is the **last 8 hex characters**, upper case, as `XXXX-XXXX`: 32 random bits.
- Measured: 583 orders of the test database, many created in the same millisecond, have 583 distinct suffixes.
- It only needs to tell apart the open orders of one seller, which is where a payment lands. Odds that two of them
  share a code (birthday bound, n(n−1)/2 / 2^32):

| Open orders of one seller | Odds of any shared reference |
| --- | --- |
| 10 | 1.0 × 10⁻⁸ (1 in 95 million) |
| 100 | 1.2 × 10⁻⁶ (1 in 870,000) |
| 1,000 | 1.2 × 10⁻⁴ (1 in 8,600) |

- That is enough for a reference that is a hint for the seller, not a key. The seller still checks the amount, and the
  order shows which account was paid. No migration and no stored code.
- The test uses two fixed ids with the same timestamp part and different random parts, and expects different references.

## 6. To measure in the E2E (testnet)

- The exact milestone status string read back after `change-milestone-status` (`payment_marked`).
- Released flag and approvals after `approve-and-release-milestones` on single-release v2.
- `withdraw-remaining-funds` fees on an excess of 5 USDC (expected protocol 0.015, platform 1 % = 0.05).
- Whether `ESCROW_ALREADY_RELEASED` comes back on a second send of the same signed release.

## 7. Cost of the excess watch

`readOnChainBalance` uses the Trustless Work key, and the tick has a budget of 30 Trustless Work calls (F-13 plan, #58).
Reading the balance of every order completed in the last 7 days on every tick does not fit: at 20 completed orders a
day that is 140 reads per tick.

Decision: attach the excess check to the hourly reconciliation of closed orders that #58 already plans.

- The orders query takes open orders first, then orders closed in the last 7 days that were not reconciled in the last
  hour.
- That run already reads the deposits trail (`reconcileOrder` step 4) and records any late `DEPOSIT` rows.
- The excess is then computed **from the database**, with no extra call: Σ `DEPOSIT` − Σ payouts, excess returns and
  fees (data-model §3).
- Only when that is at least `MIN_EXCESS` does `returnExcess` read the balance (1 call), read the escrow on chain
  (1 call: released with the seller's approval), build the return (1 call) and send it (1 call).
- Cost per closed order per hour: 0 extra Trustless Work calls in the normal case, and 4 when there is an excess to
  return.
- The return is then retried on later runs while the balance remains (FR-020).

## 8. Alternatives rejected

- **A separate "mark paid" route that sends on its own**: a second pipeline, refused by F-13 FR-001.
- **Trusting the webhook for `PAYMENT_MARKED`**: events are signals (OD-T20).
- **Server-sent events or WebSockets for the chat**: polling meets the issue and needs nothing new.
- **Encrypting chat text**: the schema stores it in clear and data-model §3 only forbids logging it. Changing that is a
  scope change for the owner, not taken here.

## 9. Decisions of the owner

The owner chose option A in the three cases (2026-12-25).

### OD-B21 — Until when does the buyer see the payment details?

OD-B09 says "from `IN_CUSTODY`". After that:

| Option | Effect |
| --- | --- |
| A. While the order is open: `IN_CUSTODY`, `PAYMENT_MARKED`, `IN_DISPUTE` (**recommended**) | The buyer can check what they paid to while waiting or in a dispute; nothing is shown once the trade is closed. |
| B. Always from `IN_CUSTODY` on, also `COMPLETED` / `CANCELLED` | Useful for the buyer's records; the seller's details stay readable forever. |
| C. Only in `IN_CUSTODY` | Most private; the buyer loses them right after marking paid, which hurts a dispute. |

### OD-B22 — Smallest excess worth returning

Each return costs the platform an XLM network fee, and anyone can send dust to an escrow.

| Option | Effect |
| --- | --- |
| A. Return any excess of at least **0.01** of the asset (**recommended**) | Dust stays in the escrow, visible to the operator; real mistakes come back. |
| B. Return any excess above 0 | Never strands money; a stranger can make the platform pay fees again and again. |
| C. A minimum set per environment | Flexible; one more setting to explain. |

### OD-B23 — How long a completed order is watched for late deposits

| Option | Effect |
| --- | --- |
| A. **7 days** after `COMPLETED`, the window F-13's scheduler already reconciles (**recommended**) | No new loop; later deposits need the operator. |
| B. Forever | Every completed escrow is read on every tick. |
| C. Only once, right after the release | A deposit landing minutes later is stranded. |

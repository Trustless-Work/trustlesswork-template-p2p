# Escrow Integration

How the P2P custody of [`business-context.md`](../product/business-context.md) is implemented on
Trustless Work v2 single-release escrows. Platform facts are cited as `TW-*` from
[`trustless-work.md`](../platforms/trustless-work.md); entities and actor actions are defined in
[`domain-model.md`](../product/domain-model.md).

**Status:** binding design. Every item here comes from a resolved decision in
[`decisions.md`](../product/decisions.md) (`OD-B12`, `OD-B13`, `OD-T03`, `OD-T04`, `OD-T08`,
`OD-T10`, `OD-T11`, `OD-T12`, `OD-T14`, `OD-T15`, `OD-T16`, `OD-T19`, `OD-T20`). Mainnet key
custody (`OD-T13`) and mainnet network fees (`OD-T17`) remain open. A feature `plan.md` may refine the _how_, but it may not
contradict this file without first updating it and the linked decision. If anything here
contradicts the business context, the business context wins.

## 1. Principles

1. **One single-release v2 escrow per order, one milestone** (RD-05, TW-ENV-3).
2. **Users sign their own role actions** with their own Cavos wallets
   ([`identity-and-wallet.md`](identity-and-wallet.md)). The app never holds a user key.
3. **The platform builds and submits; it signs only with its own wallets**, and only the
   actions listed in §2.
4. **The order state changes only after the on-chain effect is confirmed** (BR-01,
   Constitution VII). The submit response alone is not confirmation (§6).
5. **Nothing personal goes on-chain.** Titles, evidence references and dispute reasons
   are public forever: use order ids and opaque references, never names, bank data or
   free text typed by users.

## 2. Wallets

| Wallet | Escrow role | Held by | Key location | Signs |
| --- | --- | --- | --- | --- |
| Buyer wallet | `receiver`, `serviceProviders[0]` | Buyer | Cavos vault | `change-milestone-status` (payment notice), `dispute` |
| Seller wallet | `approvers[0]`, `releaseSigners[0]`; funder | Seller | Cavos vault | `deploy`, `fund`, `approve-and-release-milestones`, `dispute` |
| Platform wallet | `platform` | Platform | Server secret (`serverEnv`) | `dispute` for system flows (BR-12 timeout, cancellations from custody). Receives the platform fee. |
| Arbiter wallet | `disputeResolvers[0]` | Arbiter (human operator) | Arbiter's wallet app | `resolve-dispute` for disputes opened by a party or by timeout |
| Settlement resolver | `disputeResolvers[1]` | Platform | Server secret (`serverEnv`) | `resolve-dispute` **only** for platform-initiated cancellations (100 % to the seller); `withdraw-remaining-funds` (excess to the seller) |
| Admin wallet | `admin` | Platform operator | Offline (cold) | **Nothing in v1.** BR-07 forbids `update` and `manage-milestones`; `extend-ttl` only by a manual operator procedure if ever needed. |

Invariants, checked by the domain when an order is created and before every deploy:

- The four platform-controlled addresses are pairwise distinct (TW-ROLE-1, TW-ROLE-2).
- Buyer wallet ≠ seller wallet, and neither equals any platform-controlled address
  (`OD-B06`: the arbiter is never a party).
- Buyer, seller and platform wallets hold a trustline for the escrow asset (TW-ENV-6).
  The buyer and platform trustlines are checked before the order is created; the seller's
  before deposit.

Hot keys (platform wallet, settlement resolver) can freeze or redirect disputed funds
(TW-ROLE-5). Mitigations: they are read only through `serverEnv`, used only inside the
escrow adapter, and sign only transactions whose payload the domain built from the
order (distributions only to that order's buyer and seller addresses). Mainnet key
custody is open in `OD-T13`.

## 3. Escrow configuration (deploy payload)

Built by the server from the frozen order conditions; the seller only signs it.

| Field | Value |
| --- | --- |
| `signer` | Seller wallet |
| `engagementId` | Order id |
| `title` | `P2P order <orderId>` |
| `description` | Fixed, non-personal summary: asset amount and fee percentages. |
| `amount` | Order asset amount (token units) |
| `platformFee` | Order's `platformFeePercent` snapshot (`OD-B13`): a whole percent from 0 to 99, because the deploy refuses decimals (TW-API-7; basis points on-chain). Orders frozen earlier with decimals keep them, and their deposit answers `502 ESCROW_CONFIG_REJECTED` |
| `trustline` | Configured asset (Testnet USDC, `OD-T08`) |
| `roles.receiver` | Buyer wallet |
| `roles.serviceProviders` | `[buyer]` |
| `roles.approvers` | `[seller]` |
| `roles.releaseSigners` | `[seller]` |
| `roles.disputeResolvers` | `[arbiter, settlementResolver]` |
| `roles.platform` | Platform wallet |
| `roles.admin` | Admin wallet |
| `roles.observers` | `[]` |
| `milestones` | `[{ description: "Buyer pays seller off-chain", status: "pending", approvalsTarget: 1 }]` |

## 4. Fees

- Fees: Trustless Work protocol fee 0.3 % (TW-FEE-1) + platform fee
  `platformFeePercent` (server configuration, `OD-B13`).
- Both apply to **every settlement**: release to the buyer and return to the seller
  (TW-FEE-3, BR-02 v1.2.0, `OD-B12`).
- The order freezes `protocolFeePercent` and `platformFeePercent` at creation (BR-07)
  and shows both, plus the net amount, before acceptance:
  `net = amount − protocolFee − platformFee`.
- Rounding (`RD-09`, `src/domain/money.ts`): each fee is rounded **down** to 7 decimals on its own
  and the receiver gets the remainder, like the contract (TW-FEE-5). So net plus fees is always
  exactly the amount.
- The on-chain result is authoritative; the displayed net is an estimate that the order
  page labels as such.

## 5. Transitions

Every row runs the state-change path of [`architecture.md`](architecture.md) §3. "Build"
and "Submit" happen on the server; "Sign" happens in the actor's wallet.

| Transition | Trigger (actor) | On-chain steps (signer) | Confirmed when | Rules |
| --- | --- | --- | --- | --- |
| — → `CREATED` | Accept an offer (buyer or seller) | None. No escrow exists yet (`OD-T03`). | Order row written. | §4.2, BR-07 |
| `CREATED` → `CANCELLED` | Cancel (buyer with declaration, or seller), or deposit timeout (platform) | None with no escrow, a balance of 0, or a balance below 0.01 (left for an operator, `OD-B26`). A partial deposit from 0.01: `dispute` (platform wallet) → `resolve-dispute` 100 % to seller (settlement resolver). A deposit build still alive is waited out first. | No escrow: at once (`200`). Otherwise the scheduler: the balance read below 0.01, or the resolve's own transaction landed and a chain read shows resolved. | BR-09, BR-10, BR-11 |
| `CREATED` → `IN_CUSTODY` | Deposit (seller) | `deploy` (seller) → `fund` for the order amount (seller). | Deposit verification (§7) passes. | §4.3, BR-01, BR-03 |
| `IN_CUSTODY` → `PAYMENT_MARKED` | Mark paid (buyer) | `change-milestone-status` index 0 → `payment_marked` (buyer). Evidence: `p2p-evidence:<id>` of the buyer's latest `PAYMENT_RECEIPT`, or none; never a file, a bank reference or a name. The build is checked to be exactly this call before it is stored. | The notice's own transaction found successful by its hash; no status read (it can change later). From a wallet: its landed call, decoded. | BR-05 |
| `IN_CUSTODY` → `CANCELLED` | Buyer cancels with declaration, or payment-window timeout (platform) | `dispute` with reason `CANCELLATION` (platform wallet; skipped when the escrow already reads disputed) → `resolve-dispute` 100 % of balance to seller (settlement resolver). | The resolve's own transaction landed and a chain read shows resolved; its Horizon effects give the money rows. A balance below 0.01 never moves the order: one integrity alert and a wait. | BR-09, BR-10, `OD-T04` |
| `IN_CUSTODY` / `PAYMENT_MARKED` → `IN_DISPUTE` | Open dispute (buyer or seller); from `IN_CUSTODY` only before the payment deadline (`OD-B25`: a later one from a wallet is alerted without a hold) | `dispute` with reason `PARTY_DISPUTE` (that party). | Escrow reads as disputed. | BR-13, BR-14 |
| `PAYMENT_MARKED` → `IN_DISPUTE` | Confirmation timeout (platform) | `dispute` with reason `CONFIRMATION_TIMEOUT` (platform wallet). | Escrow reads as disputed. | BR-12 |
| `PAYMENT_MARKED` → `COMPLETED` | Confirm payment (seller) | `approve-and-release-milestones` `[0]` (seller), one atomic transaction (`OD-T03`). The server decodes what Trustless Work built and stores it only if it is exactly that call on the order's escrow, by its seller. | Its own transaction landed, a chain read shows released with the seller's approval, and the Horizon effects pay exactly the order amount: payout + both fees, to the stroop. Otherwise `MONEY_MISMATCH`, no money rows, and the order still ends as the chain shows. | BR-04, BR-06 |
| `IN_DISPUTE` → `COMPLETED` | Decide for buyer (arbiter) | `resolve-dispute`: order amount to buyer, excess (if any) to seller (arbiter wallet). | Chain read shows resolved with that distribution. | BR-15 |
| `IN_DISPUTE` → `CANCELLED` | Decide for seller (arbiter) | `resolve-dispute`: whole balance to seller (arbiter wallet). | Chain read shows resolved with that distribution. | BR-15 |

**Verified on testnet (F-05 T038, `specs/011-payment-release/tasks.md`).** Three orders were taken from offer to
`COMPLETED` through the order room's own buttons (deposit, *I have paid*, *Confirm and release*), and the Horizon
effects of each transaction were compared with the money rows:

- `deploy` and `change-milestone-status` (the payment notice) move no funds; a receipt is an off-chain `Evidence`
  row with no transaction.
- `fund` moves the order amount from the seller to the escrow; `approve-and-release-milestones` pays the buyer the
  order amount minus both fees and pays each fee to its wallet, to the stroop, leaving a balance of 0.
- An extra deposit sent outside the page came back to the seller through the hourly `withdraw-remaining-funds`
  (excess minus both fees on it), recorded as `EXCESS_TO_SELLER` plus two fee rows.
- A reload while a notice or a release was still confirming resumed the confirmation; the transaction was never
  signed twice.

**Verified on testnet with the real scheduler (F-06 T045, epic #74).** The app on `localhost:3000` and `pnpm jobs:dev
--interval 60` calling `GET /api/cron/tick`, nothing filtered, on a database of its own; no webhook arrived, so the
scheduler's reads alone ended every order. Orders of 0.1 USDC, deadlines moved in that database:

- Every ending closed: seller and buyer cancel in `CREATED` (at once, offer amount back), a partial deposit of 0.03
  returned (0.0296100 to the seller, fees 0.0000900 and 0.0003000), one of 0.005 left in the escrow, a buyer cancel in
  custody (0.0987000, fees 0.0003000 and 0.0010000), the three deposit timeouts (no escrow, deployed never funded,
  0.03 funded), the payment timeout (also a natural 30-minute one), a buyer's wallet dispute after the payment
  deadline (alert without a hold, no second dispute, resolved to the seller), the confirmation timeout (`IN_DISPUTE`,
  one `Dispute` by `PLATFORM`; the seller's release build then fails with `ESCROW_OPENED_FOR_DISPUTE_RESOLUTION`).
- Eight limits and settlements due in the same run: the timeouts decided at the first run after the deadline (the
  confirmation timeout at the second, put off by the step's budget), every one `CANCELLED` by the 4th run after that
  first run and `IN_DISPUTE` at the 2nd; no run made more than 26 Trustless Work calls.
- The app killed after the intent, the dispute sent, the dispute confirmed and the resolve sent, and started again: one
  `DISPUTE` and one `RESOLVE_DISPUTE`, each confirmed once.
- Late deposits of 0.02 on cancelled orders (the hourly mark moved back): `withdraw-remaining-funds` on a resolved
  escrow, dispute then resolve on one never disputed, each 0.0197400 to the seller.
- Money rows equal the Horizon effects to the stroop, and Σ in − Σ out equals every escrow's balance.

Rules that apply across rows:

- **No intermediate business state.** While a multi-step on-chain sequence is in
  progress (deploy then fund, or dispute then resolve for a cancellation), the order keeps
  its current state; the pending work is tracked as escrow transactions
  ([`domain-model.md`](../product/domain-model.md) §2), never as a new state (§5 is closed).
- **Accepted-but-pending actions lock the order.** Once a cancellation is accepted, the
  server refuses to build any other action for that order until it settles.
- **Excess funds.** If the balance exceeds the order amount, a buyer-favoring settlement
  sends only the order amount to the buyer; the excess returns to the seller, through the
  resolve distribution or, after a normal release, through `withdraw-remaining-funds`
  signed by the settlement resolver (TW-LC-5). The excess is not principal (BR-02).
- **Excess return (F-05 #71).** No transition. In the scheduler's hourly visit of a closed
  order (watched `EXCESS_WATCH_DAYS` = 7 days after `closedAt`, `OD-B23`), right after a
  complete `reconcileOrder`: `returnExcess` acts only on a `COMPLETED` order whose confirmed
  release is applied (or a `CANCELLED` one, below), not held, with no open transaction, and whose money rows show at least
  `MIN_EXCESS` = 0.01 (`OD-B22`). Until then it makes no Trustless Work call. Then: the balance
  (≥ 0.01 again), a chain read (released with the seller's approval), the build of
  `withdraw-remaining-funds` with the whole balance to `order.sellerAddress`, and the send: 4
  calls, started only with 4 left in the tick's budget of 30. Before signing,
  `platform-signer.ts` (the only module that reads the resolver key) decodes the build and
  signs only `withdraw_remaining_funds(resolver, trustless_work_address, { seller: balance })`
  on the order's escrow; anything else is never signed and alerted once per order
  (`MONEY_MISMATCH`, `PLATFORM_BUILD_UNEXPECTED`, no hold). It goes through the parties' own
  write-ahead claim and send (one `SUBMITTED` per order); only the network ends it; the
  confirmation records `EXCESS_TO_SELLER` + both fees (G-11). The landed return is the order's
  own transaction (matched by hash): no alert, no hold. A failure is tried again at the next
  visit, at most hourly. Without the key the app runs, and each tick logs `cron.excess_off`
  once. Each run visits one due closed order before the open ones (`CLOSED_SHARE`), so `N`
  closed orders due at once are all visited within `N` runs, whatever the open load.
- **Cancellation with custody, measured on testnet (F-06, `specs/012-cancellation-time-limits/research.md` §2–§5).**
  `dispute_escrow(platform, "CANCELLATION <orderId>")` by the platform wallet, then
  `resolve_dispute(resolver, <Trustless Work fee address>, { seller: balance })` by the settlement resolver. Both fees are
  taken on the whole balance, rounded down like a release. After the resolve the escrow reads `isDisputed: false`,
  `resolved: true`, balance 0. A deposit can land on a disputed escrow; a resolve built for an older balance fails on the
  network (contract error `#17`) and is built again. The resolver can resolve a dispute a party opened. After a resolve,
  `withdraw-remaining-funds` returns a late deposit. The settlement is locked by `settlementIntent`; a party step that
  landed before the intent was accepted wins in ledger order and drops the intent.
- **Late deposits on a cancelled order (`OD-B26`).** The excess return above also runs on a `CANCELLED` order, with the
  same minimum and window: `withdraw-remaining-funds` when the escrow reads resolved or released; otherwise the platform's
  `dispute` then the resolver's `resolve-dispute`, one step per hourly visit.
- **Dispute reasons on-chain** are fixed codes (`PARTY_DISPUTE`, `CONFIRMATION_TIMEOUT`,
  `CANCELLATION`) plus the order id. User text stays in the app (`OD-B07`).

## 6. Transaction handling

1. **Build.** The route handler checks session, actor and transition (domain), refuses if
   the order already has a `SUBMITTED` transaction, calls the escrow adapter, and stores an escrow transaction: order, action, expected signer,
   `txHash`, `unsignedXdr`, status `BUILT`. It returns `unsignedXdr` to the client.
2. **Sign.** The client signs with `wallet.signXdr` (CV-13) **without re-preparing**
   (TW-TX-1). The user approves in the Cavos vault modal (CV-16). Unsigned transactions are
   short-lived (TW-TX-7): an expired one becomes `EXPIRED` and is built again.
3. **Submit.** The client posts the signed XDR to the same order's submit route. The
   server checks that the signed transaction's hash equals the stored `txHash`, that
   the source is the expected signer, that the signer's signature verifies and that `maxTime` has not passed
   (`XDR_MISMATCH`, `TRANSACTION_EXPIRED`), then calls `send-transaction`. Any other XDR is
   rejected, so the platform's API key never relays a transaction the domain did not
   build.
4. **Result** (TW-TX-3). The transaction is marked `SUBMITTED` under the order's lock **before**
   `send-transaction` is called (write-ahead), so two requests cannot both send it. The answer of
   the send never moves the order. A `429` keeps it `SUBMITTED` and the client sends the **same**
   signed XDR again (`RATE_LIMITED`). Any other refusal keeps it `SUBMITTED` too, with the TW `code`
   stored for the screen (TW-API-5): the signer holds an envelope that can still land until
   `maxTime`, so only the network ends it.
5. **Confirm.** The server finds the transaction **by its hash** on the network (Stellar RPC, then
   Horizon past RPC retention): landed → `CONFIRMED`, failed → `FAILED`, absent after `maxTime` →
   `EXPIRED`. Then it applies the effect (§5, "Confirmed when") and writes the new order state and
   its history entry in one database transaction (BR-16). Confirmation comes from whichever
   arrives first: the client's confirm calls after a submit, a webhook, or reconciliation. It is
   **idempotent**: a `CONFIRMED` transaction re-applies its effect until it holds.
6. **Platform-signed actions** (platform wallet, settlement resolver) run the same loop on
   the server: build, sign with the server key, verify, submit, confirm.

**What F-13 and F-06 reuse** (`src/server/escrow-transactions.ts`, `src/server/deposit-verification.ts`). Both functions
take ids only, read the current state themselves (`OD-T20`), need no session (the caller checks who may ask), are
idempotent, and move orders only through `moveOrder`:

- `confirmEscrowTransaction(txId, { requestId })`: settles one transaction by its hash and applies its effect (the
  deploy records the `Escrow` reference; the fund runs the deposit check). Called by the confirm route and by
  `reconcileOrder` (§8 step 4).
- **Steps in ledger order** (F-05 FR-036): a party's dispute, payment notice or release moves the order only in ledger
  order with the order's other steps, custody included (a step that landed before the deposit that gave custody is never
  applied). `reconcileOrder` applies them, own and adopted, sorted by `ledgerSeq`, and inside one ledger by the network's
  application order. The scheduler's direct confirm only settles by hash (`deferSteps`). The confirm route applies a step
  at once only when no earlier step of the order known to the database waits (G-16).
- `recheckDeposit(orderId, { requestId })`: the deposit check of §7; a pass moves the order to `IN_CUSTODY` with the
  fund's `submittedAt`, so a deposit sent before the deadline counts even if confirmed after it. Called by
  `confirmEscrowTransaction` and `reconcileOrder`.
- **F-13** does not call them directly: the webhook and the scheduler both run `reconcileOrder(orderId, { requestId })`
  (`src/server/reconciliation.ts`), which calls the two above and never writes the state itself.
- **Holds** (`OD-B19`, `OD-B20`): `storeBuilt`, `submitEscrowTransaction` and `moveOrder` refuse a held order with
  `409 ORDER_ON_HOLD`. Settling by hash still runs, because it records what the chain did: a deposit check that passes
  on a held order stores its `DEPOSIT` receipts, and the move waits until the hold is lifted.
- **F-06's limits step** (#78, `src/server/time-limits.ts`): the scheduler's step 2 lists the due orders with
  `dueLimits` (not held, not final; a settlement accepted, or past the deadline of the state, the deadline itself
  counting as past; by id in a rotation; each branch reads its `(state, deadline)` index) and runs `advanceLimit` once
  per order. A step sent before the deadline is always settled first and wins; the timeout is then accepted as the
  platform (`acceptSettlement`) and returned by the settlement (#77).
  - **Deposit timeout**: every `SUBMITTED` `DEPLOY`/`FUND` and every confirmed `FUND` not moved yet is confirmed by hash
    (`confirmEscrowTransaction`, which runs the deposit check): a fund sent before the deadline moves the order to
    `IN_CUSTODY` by its `submittedAt`. One still sent, or sent in time and whose check may still pass (not indexed,
    unread, truncated), makes it wait. A failed or expired one never does. With no escrow the order is `CANCELLED` at
    once, with no call, and the offer gets its amount back.
  - **Payment timeout**: `confirmOpenSteps(MARK_PAID)`, then `hasOpenNotice` (a notice refused for good never blocks).
    A notice sent from a wallet has no row until reconciliation adopts it at its ledger time, so while the escrow's
    milestone reads `payment_marked` (1 call) and no notice of the order was judged (no confirmed `MARK_PAID` row, no
    alert on a `tw_ms_change`), the timeout waits. A party's dispute sent after the deadline is refused by the state
    machine (`OD-B25`), alerted without a hold, and the settlement returns the USDC to the seller.
  - **Confirmation timeout**: `confirmOpenSteps(APPROVE_AND_RELEASE)` and the platform's own dispute confirmed by hash;
    a release still sent or confirmed without its move holds it back. Then the chain (1 call): released or disputed →
    nothing of ours (reconciliation judges that step by its ledger time); otherwise the platform wallet's
    `dispute_escrow` with `CONFIRMATION_TIMEOUT <orderId>` (build and send, 2 calls), re-checked under the order's lock;
    its confirmed effect moves the order to `IN_DISPUTE` with one `Dispute`. It never releases nor cancels; a release
    that lands first makes the contract refuse it (`FAILED`).
  - **Keys**: without the platform keys only orders with no escrow are due; the others are counted and logged once per
    run (`cron.limits_off`), and `advanceLimit` starts nothing on an order with an escrow.
  - **Bound** (FR-030, SC-003): at most 5 calls a visit and 15 in the step, a visit only with 5 left. Measured with the
    real driver on a fake network, a run each minute: 3 due orders are decided at the first run, `CANCELLED` by the 4th
    (payment timeout) or `IN_DISPUTE` at the 1st (confirmation timeout); 6 need two more runs; orders that only wait
    (a live deposit build) cost no call and delay the others by at most one run.

Terminal transitions (`COMPLETED`, and `CANCELLED` after custody) and the
`IN_CUSTODY` verification read the **chain-authoritative** endpoints (on-chain escrow and
on-chain balances, see `platforms/trustless-work.md` §6), not only the read-model (`OD-T11`).

## 7. Deposit verification (BR-01)

`CREATED` → `IN_CUSTODY` requires **all** of:

- [ ] The escrow's `contractId` is the one returned by this order's `deploy`.
- [ ] `anomalies` is empty; `type` is `single-release`; `contractVersion` is `v2`.
- [ ] `snapshot.engagementId` equals the order id.
- [ ] Roles, `amount`, `platformFee`, trustline asset and the single milestone equal §3
      exactly, read from the on-chain escrow: the trustline is the asset's SAC contract id
      (Testnet USDC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), not the
      issuer, and the milestone's target is `approvals.target` 1 (reads have no
      `approvalsTarget`). On-chain amounts arrive as numbers (TW-API-6).
- [ ] Not disputed, not released.
- [ ] On-chain balance ≥ order amount.
- [ ] Deposits **from the seller wallet** add up to at least the order amount. Transfers from
      others neither count nor block: they are excess (§5). Otherwise anyone could stop an
      order by sending dust.

A failing check never moves the order. If the deposit window expires first, the order is
cancelled (BR-09) and any balance returns to the seller (§5).

## 8. Webhooks

Endpoint: `POST /api/webhooks/trustless-work`, registered in the Backoffice for the
configured network with all `escrow.*` events (TW-WH-1).

1. Read the **raw body** (at most 64 KiB, `413` above), verify the Standard Webhooks signature
   with `TRUSTLESS_WORK_WEBHOOK_SECRET` in constant time, and reject timestamps more than 5
   minutes off (TW-WH-4, TW-WH-5). Invalid → `401`, nothing stored, nothing explained. No secret
   configured → `503`. The body and the signature are never logged.
2. Insert the **envelope** into the inbox keyed by the signed `webhook-id` (unique), **before
   answering**. New → `204`, duplicate → `200`. `data.escrow` is not stored (`OD-T20`). After a
   valid signature only a body that is not a JSON object is refused (`400`): an unknown type, or
   a body without a usable `type`, `network` or `contractId`, is stored as `IGNORED` with its
   reason, so Trustless Work does not retry it (TW-WH-8). Odd secondary fields (`ledgerSeq`,
   indexes, `txHash`, `timestamp`) never ignore an event: they are converted or stored as null,
   with a warning. A refusal writes nothing, not even an audit row.
   Events of another network, of an escrow that is no order's, and `funded`,
   `milestone_approved` and `ttl_extended` are stored as `IGNORED` too.
3. The `2xx` means "stored", never "processed". Processing runs after the answer and the
   scheduler retries what is left (`RECEIVED` or `FAILED`, up to 10 attempts), because
   `after()` is best effort (TW-WH-7, `specs/010-webhooks/research.md` §2). Each attempt claims
   the row by comparing `attempts`; an event a later reconciliation already covered is marked
   processed without any call.
4. Process: **one routine for every type**, `reconcileOrder` (`src/server/reconciliation.ts`),
   the same one the scheduler runs. The event is only a signal: its type and hash choose
   nothing, so late, repeated or unordered deliveries lead to the same reads (TW-WH-6).
   - Steps 1–2: confirm the order's `BUILT`/`SUBMITTED` transactions by hash, and a `CONFIRMED`
     deploy whose `Escrow` is not recorded yet (`confirmEscrowTransaction`, §6.5), which runs their
     effect (deploy → escrow, fund → §7). While that escrow is missing the run is not finished.
   - Step 3 (#59): read `GET /escrows/{contractId}/events`, oldest first. The events of one
     transaction are one action (`tw_ms_approve` + `tw_release` is one release). The order's own
     transactions are skipped; every other one goes to `classifyOutsideAction`:
     - deposits, TTL extensions, an approval alone and a signer with no role are skipped (no
       alert, no hold: FR-031);
     - a party's dispute is accepted only when the escrow reads disputed on the chain, or
       resolved (a resolve clears `isDisputed`, testnet read of #59): it is adopted as a
       `CONFIRMED` `DISPUTE` and `confirmEscrowTransaction` moves the order (`PARTY_DISPUTE`, at
       the ledger close time). Neither yet → "not yet", never an alert;
     - anything else raises the integrity alert of §10 G-14, with a hold only as `OD-B19` says.
       An alerted payout's money rows are read from its Horizon effects like ours, once.
     The signer is the payload's field of the table below. An event with no signer in its payload
     is judged by the transaction's source account on Horizon, never guessed. A kind not seen on
     testnet, signed by a role, alerts without a hold.
   - After a hold is lifted, the move of a `CONFIRMED` transaction that a hold refused is applied by
     the next run (the scheduler's, with no page open), even when its events are `PROCESSED`: the
     fund through the deposit check of step 4, a dispute through steps 1–2.
   - Step 4: deposits. `CREATED` → the deposit checks (§7); later → the trail's `DEPOSIT` rows,
     order's asset only, whole transactions.
   - Step 5 (#57): a final order (`COMPLETED`, `CANCELLED`) whose trail was read whole, with nothing
     else pending, and whose on-chain balance in the order's asset is 0: Σ `DEPOSIT` = Σ the other
     kinds (`isBalanced`), else `MONEY_MISMATCH`, once, without a hold.
   - The run **finishes well** only when no source lagged: no transaction still open, no deposit
     check waiting for the read-model (a short balance read from the chain counts as finished),
     no confirmed deploy without its `Escrow`, no party dispute the chain does not read yet, no
     alerted payout whose effects Horizon has not shown, no signer Horizon has not shown, and every
     webhook it would cover names a transaction one of its reads showed (an event out of its 10
     attempts, alerted as `webhook.retries_exhausted`, no longer counts: one unprovable delivery never
     blocks an order). Only then `Escrow.reconciledAt` gets the start time,
     and the event is `PROCESSED`. Otherwise the event is `FAILED` `RECONCILE_PENDING`, left for
     the scheduler. Webhooks never bypass the domain.
   - **Limit and floods (FR-031):** the events and the trail are read from the first page on every
     run, with no stored cursor: events at most 3 pages of 100 each way (`MAX_EVENT_PAGES`), the
     trail at most 20 pages of 200 (`MAX_TRAIL_PAGES`). Anyone can deposit, so a cut read is never
     "not yet": it would let a stranger exhaust the retries and alert. A cut events read also reads
     the 3 newest pages, so a later outside action is not hidden behind dust; only the middle stays
     unread. Then one read of the escrow's flags shows what the middle hid, when nothing read, owned
     or recorded explains it:
     - released or resolved, with no payout known (no money rows of it, no alert for it) → the
       release signer's or resolver's action, alerted with no transaction (`RELEASED_UNREAD`,
       `RESOLVED_UNREAD`), held as `OD-B19` says. Its transaction, read later, records its money
       rows and holds nothing again;
     - disputed → `DISPUTED_UNREAD`, never a hold: the signer cannot be named, so nothing is
       adopted and the order does not move.
     With a cut read the webhook check of the line above is skipped, and the balance check of
     step 5 too. A deposit check cut by a flood (`DEPOSITS_TRUNCATED`, still 10 pages: a lower bound
     would make a real deposit cheaper to hide) is not lag either: the scheduler keeps watching.
     Budget: one run of a flooded order makes at most 28 Trustless Work calls past custody and 20
     in `CREATED` (≤ the tick's 30, `TICK_TW_CALLS`); a healthy order is reconciled within two
     ticks of a flooded one.
5. When a movement of funds is confirmed, record it in `MoneyMovement`
   ([`data-model.md`](data-model.md) §3): payouts and fees from the Horizon effects of the
   confirmed transaction, in the order's asset only; deposits from the Trustless Work trail.

Kinds of the events read, measured on testnet (T014, T008, `specs/010-webhooks/research.md` §4).
`actor` is null on every row; the signer is in `payload`. The order of the table is the precedence
inside one transaction:

| Kind | Signer field | Escrow step |
| --- | --- | --- |
| `tw_init` | — | `DEPLOY` |
| `tw_fund` | `funder` | `FUND` (deposits: step 4) |
| `tw_ms_change` | `serviceProvider` | `MARK_PAID` (F-05) |
| `tw_dispute` | `signer` | `DISPUTE` |
| `tw_disp_resolve` | `disputeResolver` | `RESOLVE_DISPUTE` |
| `tw_ms_approve` + `tw_release` (same transaction) | `approver`, `releaseSigner` | `APPROVE_AND_RELEASE` |
| `tw_withdraw` | `disputeResolver` (the contract authenticates it) | `WITHDRAW_EXCESS` |
| `tw_update`, `tw_ms_manage` | `admin` | none: never allowed (BR-07) |

| Event | Effect |
| --- | --- |
| `escrow.initialized` | Link `contractId` to the order (if not linked yet). |
| `escrow.deposited` | Run deposit verification (§7). `escrow.funded` is ignored: the same funding also emits `deposited` (TW-WH-9). |
| `escrow.milestone_status_changed` | Confirm `IN_CUSTODY` → `PAYMENT_MARKED`. |
| `escrow.milestone_approved` | No transition (approval and release are atomic). |
| `escrow.released` | Confirm `PAYMENT_MARKED` → `COMPLETED`. |
| `escrow.disputed` | Confirm the pending dispute or cancellation step. |
| `escrow.dispute_resolved` | Confirm `COMPLETED` or `CANCELLED` from the distribution. |
| `escrow.withdrawn` | Record the excess return; no transition. |
| `escrow.updated`, `escrow.milestones_managed` | **Integrity alert**: must never happen on an order escrow (BR-07). No transition. |
| `escrow.ttl_extended`, unknown types | Store and ignore (TW-WH-8). |

**Reconciliation** (`GET /api/cron/tick`, `OD-T05`; `src/server/scheduler.ts`): every run confirms
the open transactions by hash, retries the unfinished events, and reconciles every open order in
turn (then those closed in the last 7 days, hourly) through `GET /escrows/{contractId}/events`, so
an order is re-checked when no confirmation arrived in time and after any webhook outage
(TW-WH-7). Budget and order: `specs/010-webhooks/contracts/webhooks-api.md`.

## 9. Server adapter

- One server-only module in `src/lib/trustless-work/` (`client.ts` imports `server-only`)
  wraps `@trustless-work/escrow-js`, pinned to exactly `1.0.0-beta.4` (`OD-T10`,
  TW-SDK-8): one `TrustlessWorkClient` with `baseURL` (`TRUSTLESS_WORK_API_URL`, beta by
  default) and `apiKey` (`TRUSTLESS_WORK_API_KEY`) from `serverEnv.trustlessWork`, and a
  **15 s timeout**, because the SDK has none (TW-SDK-2). Features call it only from route
  handlers or server code, never from the browser.
- The React SDK `@trustless-work/escrow` is **not used**: it puts the API key in the
  browser (TW-SDK-7, `ENV.mdc`). Nor are the escrow helpers of `@cavos/kit`
  (`TrustlessWorkEscrow`, `deployEscrow`, …): ESLint rejects their import.
- The SDK lacks single-release `approveAndReleaseMilestones` (TW-SDK-4) and the on-chain
  escrow, `escrow-balances` and deposits reads (TW-SDK-5): the adapter calls
  `POST /escrow/single-release/v2/approve-and-release-milestones`,
  `GET /escrow/single-release/v2/{contractId}`, `…/escrow-balances` and
  `GET /escrows/{contractId}/deposits` with its own `fetch`, same base URL, key and timeout.
- Every answer is checked with a Zod schema written from live answers (SDK types lag the
  API); an unexpected shape fails safely. Amounts are converted only here: app decimal
  strings to numbers for writes, on-chain numbers to strings with `toFixed(7)`, both
  refused at or above 10^8.
- Errors become `EscrowServiceError` with `kind` (`rejected`, `rate_limited`, `timeout`,
  `unavailable`, `unexpected`), `status`, `code`, `traceId` and `retryAfterSeconds`. Only
  a 429 of `send-transaction` is known not to be relayed; after any other failure the fate
  is found by hash (TW-TX-8), and a refusal never ends a transaction. The SDK drops response headers, so the adapter reads non-2xx answers in its
  own `fetch`. A message for people is chosen by `code`; raw upstream bodies never reach
  the client (`BFF_SECURITY.mdc`).
- Trustless Work cannot look a transaction up by hash (TW-TX-8): unknown outcomes are
  resolved on Stellar RPC `getTransaction`, Horizon only outside its retention
  (`specs/008-custody/research.md` §2).

## 10. Known risks

| ID | Risk | Mitigation | Tracked in |
| --- | --- | --- | --- |
| G-01 | No refund without a dispute (TW-LC-4). | Cancellation = platform dispute + settlement resolver (§5). | `OD-T04` (resolved) |
| G-02 | No on-chain timers (TW-LC-3). | Off-chain scheduler with the same domain checks. | `OD-T05` |
| G-03 | Fees also apply when funds return to the seller (TW-FEE-3). | BR-02 v1.2.0 and disclosure at acceptance. | `OD-B12` (resolved) |
| G-04 | The admin could update an escrow before funding (TW-LC-1). | Admin key is cold and never used; §7 compares every field; `escrow.updated` raises an alert. | §2, §8 |
| G-05 | The buyer must not pay before custody (BR-01). | Payment details are revealed only from `IN_CUSTODY` (`OD-B09`). | F-05 |
| G-06 | Approval and release could diverge. | Atomic `approve-and-release-milestones`. | `OD-T03` (resolved) |
| G-07 | Missing trustlines fail late (TW-ENV-6). | Trustline checks before order creation and deposit (§2). | F-03, F-04 |
| G-08 | v2 is testnet only and unaudited (TW-ENV-1). | Testnet USDC only. | `OD-T08` (resolved) |
| G-09 | Server hot keys can freeze or redirect disputed funds (TW-ROLE-5). | §2 mitigations; mainnet custody pending. | `OD-T13` |
| G-10 | SDK approve-and-release documented as multi-release only (TW-SDK-4). | REST fallback in the adapter (§9). | F-05 plan |
| G-11 | `withdraw-remaining-funds` charges **both fees** (measured on testnet 2026-12-24, TW-FEE-3): returning an excess to the seller costs them 0.3 % + the platform fee of that excess, rounded down like a release (again on 2026-12-25, F-05 #71: an excess of 0.05 USDC gave the seller 0.0493500, protocol 0.0001500, platform 0.0005000, escrow 0). Both fees are recorded as `PROTOCOL_FEE` and `PLATFORM_FEE` rows of the withdraw (F-13 #57): without them the ledger is short by those fees, and the balance check of §8 step 5 (`isBalanced`) raises `MONEY_MISMATCH`. | The seller bears them and is told before depositing (BR-02 v1.3.0, `OD-B17`). | F-04 research §3, F-05 |
| G-13 | Users have no XLM for network fees (TW-TX-6, CV-11). | Friendbot during onboarding on testnet; mainnet pending. | `OD-T16`, `OD-T17` |
| G-14 | A user can sign and submit a role action directly on Stellar, outside the app (for example, a seller releasing before the payment notice). | Reconciliation compares chain and order. An allowed and verified action is adopted as a confirmed transaction. Anything else raises an integrity alert for the operator, and a hold only if it moved money, changed a role or the configuration, or came from the platform's keys (`OD-B19`). A stranger causes neither. A hold refuses every build, send and move (`409 ORDER_ON_HOLD`), never sets a state, and is lifted with `pnpm orders:lift-hold` (`OD-B20`, [`operations.md`](../guides/operations.md)). | F-13 (#59) |
| G-15 | A buyer who accepts and cancels repeatedly makes the seller pay fees on each return (`OD-B12`). | Fees shown before the deposit; a 24-hour buyer pause after three cancellations in custody (their own or by the payment time limit) within 24 hours (`OD-B24`, BR-10). A new wallet escapes it. | F-06 |
| G-16 | The page's confirm route applies the app's own step at once, but it cannot know a party's wallet step that landed earlier and is not adopted yet (FR-036). | It defers behind every earlier step the database knows; reconciliation adopts a wallet step later and judges it against the state then. A move already applied is not reordered. | F-05 (#67) |
| G-12 | v2 is beta: endpoints and fields may change. | Re-verify `platforms/trustless-work.md` before each plan; Zod-validate every response. | Every plan |

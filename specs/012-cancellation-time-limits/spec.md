# Feature Specification: Cancellation and time limits (F-06)

**Feature Branch**: `012-cancellation-time-limits`

**Created**: 2027-01-01

**Status**: Draft. Three owner decisions are open: `OD-B24`, `OD-B25`, `OD-B26` (marked `[NEEDS CLARIFICATION]`). They
block `/speckit.plan`.

**Input**: Epic #74 "[Epic F-06] Cancellation and time limits" and its sub-issues #75–#79: close orders fairly when
someone cancels or time runs out. Facts and measurements: [`research.md`](research.md).

## Clarifications

### Session 2027-01-01

The gaps below had a technical answer, taken without asking. They are open to correction in review:

- Q: How does USDC in custody go back to the seller? → A: Only through the escrow: the platform wallet signs `dispute`
  with reason `CANCELLATION <orderId>`, then the settlement resolver signs `resolve-dispute` with the whole on-chain
  balance to the order's seller (OD-T04, OD-T15, TW-LC-4). The order goes from its state straight to `CANCELLED`. It never
  shows `IN_DISPUTE`. Measured on testnet (research §2).
- Q: Who pays what? → A: The seller gets the balance minus 0.3 % and the platform fee, each rounded down to 7 decimals
  (BR-02, OD-B12, research §3). The platform pays the network fees of its two transactions, about 0.003 XLM (research §6).
- Q: A cancellation is accepted but its on-chain steps are not done? → A: The order keeps its state and is locked by its
  settlement intent: no other action starts, no notice, no release, no deposit, no other cancellation (#76). The screen
  says *Returning funds*.
- Q: What if the escrow's balance changes between building the resolve and sending it? → A: The contract refuses it and
  the transaction fails on the network (measured: `STELLAR_TX_OPERATION_FAILED`, contract error `#17`). The next step
  reads the balance again and builds again. A lost race costs one network fee, never money.
- Q: The escrow is already disputed when the cancellation starts its dispute? → A: It skips its own dispute and resolves,
  when the cancellation goes on (research §8.3). The resolver can resolve a dispute a party opened (measured).
- Q: A party disputes from their wallet while a cancellation settles? → A: If the party's dispute landed after the
  cancellation was accepted, the lock refuses it: an integrity alert without a hold (OD-B19), and the cancellation
  finishes. If it landed before (the platform had not seen it yet), the dispute wins in ledger order: the cancellation is
  dropped, the order goes `IN_DISPUTE`, and no funds move.
- Q: A cancellation in `CREATED` while the seller is signing a deposit? → A: A deposit already sent refuses the
  cancellation (#75). A deposit prepared but not sent does not: the cancellation is accepted, the seller's send is refused,
  and the platform waits until that prepared deposit can no longer land (about 5 minutes) before it reads the balance.
- Q: When exactly does time end? → A: At the deadline itself. An action at or after it is late; a step counts by when it
  was sent (the server's write-ahead time, or the ledger close time of a step sent from a wallet). This is F-05's rule.
- Q: "Check deadlines on every user action" (#78)? → A: Every action is refused from its deadline on, whatever the
  scheduler does (OD-T05). The timeout itself runs in the scheduler, not inside a person's request.
- Q: Is a hold respected? → A: No time limit starts on a held order (BR-08, OD-B20). A settlement already started pauses
  at its next step and goes on after the lift. An expired deadline acts at the first tick after the lift.
- Q: Does the confirmation timeout need the lock? → A: No. It is one platform dispute. Once it lands, the contract refuses
  any release (measured) and the order goes `IN_DISPUTE` with a `Dispute` row opened by the platform, reason
  `CONFIRMATION_TIMEOUT`.
- Q: Where does the settlement run? → A: It starts right after the cancellation is accepted, and the scheduler carries
  every step to the end, also after a crash. How late a limit can act is in FR-030.
- Q: Does the buyer still see the payment details while a cancellation settles? → A: Yes, the order is still
  `IN_CUSTODY` (OD-B21), under a warning not to pay.
- Q: Is a migration needed? → A: No. `settlementIntent`, `settlementIntentAt`, `CancellationDeclaration`, the dispute and
  resolve actions, the money kind `RETURN_TO_SELLER` and the history reasons exist (research §1).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Leave an order before any deposit (Priority: P1)

Before the seller deposits, either party can leave the order. The buyer first declares they have sent no money. The
offer gets its amount back. If a part of a deposit reached the escrow, it goes back to the seller first.

**Why this priority**: the most common way out of an order, and the first time-free exit (BR-11, OD-B01).

**Independent Test**: create orders and cancel as buyer (with and without the declaration) and as seller; cancel while
a deposit is being sent; cancel with a partial deposit on testnet.

**Acceptance Scenarios**:

1. **Given** an order in `CREATED`, **When** the seller cancels, **Then** it is `CANCELLED` at once, the history shows the
   seller, and the offer's available amount grows by the order amount.
2. **Given** an order in `CREATED`, **When** the buyer cancels without the declaration, **Then** it is refused
   (`DECLARATION_MISSING`), also through the API directly.
3. **Given** the buyer cancels with the declaration, **Then** the declaration is stored with its text version and time,
   and the order is `CANCELLED`.
4. **Given** the seller's deposit was sent and not confirmed yet, **Then** a cancellation is refused
   (`TRANSACTION_IN_FLIGHT`).
5. **Given** a cancellation and a deposit at the same time, **Then** exactly one wins: the order ends either
   `IN_CUSTODY` with no cancellation, or `CANCELLED` with every deposited stroop returned to the seller, minus fees.
6. **Given** 0.03 USDC in the escrow from a partial deposit, **When** anyone cancels, **Then** the seller gets it back
   minus fees before the order is `CANCELLED`, and the return and its fees are money rows.

---

### User Story 2 - The buyer cancels in custody after declaring no payment (Priority: P1)

In `IN_CUSTODY`, before marking paid, the buyer may cancel after ticking an explicit declaration that they sent no money.
The seller never can.

**Why this priority**: it is the only way out for a buyer who changed their mind, and the rule that protects the seller
from a buyer who paid and then cancels (BR-10, BR-11, OD-B04).

**Independent Test**: as buyer, cancel in custody with and without the declaration; as seller, try; try every other
action while it settles.

**Acceptance Scenarios**:

1. **Given** `IN_CUSTODY`, **When** the seller asks to cancel, **Then** it is refused, by the screen and by the server.
2. **Given** the buyer cancels without the declaration in the request, **Then** it is refused, even if the screen was
   bypassed.
3. **Given** the buyer cancels with it, **Then** the declaration is stored, the settlement intent is set, and the order
   shows *Returning funds* to both.
4. **Given** the intent is set, **Then** every other action is refused: mark paid, release, dispute, another
   cancellation, a deposit, and the same action sent again returns the same settlement.
5. **Given** the buyer's notice was sent and not confirmed, **Then** the cancellation is refused.
6. **Given** `PAYMENT_MARKED`, **Then** the buyer cannot cancel.

---

### User Story 3 - The USDC goes back to the seller safely (Priority: P1)

An accepted cancellation with custody returns the whole escrow balance to the seller, through the platform wallet's
dispute and the settlement resolver's resolve, and never to anyone else.

**Why this priority**: it is the money path of every cancellation and timeout with custody (OD-T04, BR-02, BR-03).

**Independent Test**: on testnet, cancel an order in custody; stop the server after each step and start it again; change
the balance between the build and the send; dispute from the buyer's wallet first.

**Acceptance Scenarios**:

1. **Given** an accepted cancellation, **Then** the platform disputes with reason `CANCELLATION <orderId>`, the resolver
   resolves the whole balance to the order's seller, and the order moves straight to `CANCELLED`.
2. **Given** the resolve landed, **Then** the return to the seller and both fees are money rows, their sum is the balance,
   and the history has no `IN_DISPUTE`.
3. **Given** a build that pays any other address, or any other call, **Then** the server never signs it and raises
   `PLATFORM_BUILD_UNEXPECTED` once.
4. **Given** the process stops after any step, **Then** the next run continues from that step and never repeats a step
   that landed.
5. **Given** the balance changed after the resolve was built, **Then** that resolve fails on the network and the next
   one pays the new balance.
6. **Given** the escrow is already disputed (by a party, after the cancellation was accepted), **Then** no second dispute
   is built and the resolve still returns the balance.

---

### User Story 4 - Time limits act even if nobody opens the app (Priority: P1)

No deposit in 15 minutes: the order is cancelled. No payment notice within the offer's window: the order is cancelled and
the USDC returns to the seller. No confirmation in 60 minutes after the notice: the order goes to dispute. Time never
releases or cancels an order after the notice.

**Why this priority**: it is what makes every waiting step end (BR-08, BR-09, BR-12, OD-B02).

**Independent Test**: tests with a controlled clock just before, at and after each deadline; on testnet, let each limit
pass with no page open.

**Acceptance Scenarios**:

1. **Given** `CREATED` and the deposit deadline passed with no deposit, **Then** the order is `CANCELLED` by the
   platform (`DEPOSIT_TIMEOUT`), and any partial deposit is returned first.
2. **Given** a deposit sent before the deadline and confirmed after it, **Then** the order is `IN_CUSTODY`, not cancelled.
3. **Given** `IN_CUSTODY` and the payment deadline passed with no notice, **Then** the order is `CANCELLED`
   (`PAYMENT_TIMEOUT`) through the same return as US3.
4. **Given** a notice sent before the payment deadline, confirmed after it, even from the buyer's wallet outside the app,
   **Then** the order is `PAYMENT_MARKED`, not cancelled.
5. **Given** `PAYMENT_MARKED` and the confirmation deadline passed, **Then** the platform disputes with reason
   `CONFIRMATION_TIMEOUT`, and the order goes `IN_DISPUTE` with a `Dispute` opened by the platform.
6. **Given** a release sent before the confirmation deadline, **Then** the order ends `COMPLETED`, never `IN_DISPUTE`.
7. **Given** `PAYMENT_MARKED`, **Then** time never moves it to `COMPLETED` or `CANCELLED`; **given** `IN_DISPUTE` or a
   held order, **Then** time moves nothing.
8. **Given** every timeout, **Then** the history's actor is `platform`.

---

### User Story 5 - Everyone knows the time left and what happens at the end (Priority: P2)

The order room shows a countdown for the step it waits for, warns near the end, says what happens when time ends, and,
once closed, who or what cancelled it.

**Why this priority**: limits are fair only when people see them (#79, app-flow §5).

**Independent Test**: walk each state as buyer and seller at 1280 and 390 px, light and dark, with a screen reader.

**Acceptance Scenarios**:

1. **Given** each waiting state, **Then** the countdown names the step, the time left, and the consequence (FR-033).
2. **Given** the last 5 minutes, **Then** the countdown shows a warning; screen readers hear it once, not every second.
3. **Given** the buyer opens *Cancel*, **Then** the dialog has an unchecked declaration box, says the fees the seller
   bears when USDC returns, and cannot be sent until the box is ticked.
4. **Given** a settlement in progress, **Then** both see *Returning funds* and no action.
5. **Given** `CANCELLED`, **Then** both see who or what cancelled it, the amount returned and both fees from the money rows,
   and links to the transactions.

### Edge Cases

- A cancellation in `CREATED` with no escrow deployed, or deployed and never funded: no on-chain step at all; balance 0
  means `CANCELLED` at once (research §5, E3).
- A stranger sends dust to the escrow of a cancelling order: the resolve pays the balance it reads; a race costs one failed
  resolve (research §5).
- A deposit that reaches the escrow after the order is `CANCELLED`: `[NEEDS CLARIFICATION: OD-B26]`.
- A party's dispute in `IN_CUSTODY` after the payment deadline, before the platform acts:
  `[NEEDS CLARIFICATION: OD-B25]`.
- A party's dispute that landed before a cancellation was accepted but was not seen yet: the dispute wins; the intent is
  dropped and the order goes `IN_DISPUTE`; no funds move.
- The buyer marks paid from their wallet after their own cancellation was accepted: refused by the lock, integrity alert
  without a hold, the cancellation finishes.
- The seller releases from their wallet after the confirmation deadline: if it lands before the platform's dispute, the
  escrow is released and the order follows F-13's rule (late release: alert and hold, OD-B19); after the dispute, the
  contract refuses it (research §5, E5).
- The platform's dispute finds the escrow released (`ESCROW_ALREADY_RELEASED`): the confirmation timeout does nothing
  more; reconciliation applies the release.
- A hold arrives mid-settlement: the next step waits; a transaction already sent is still found by hash; after the lift the
  settlement resumes (OD-B20).
- The platform wallet or the resolver has no XLM: each send is refused, the row ends only by the network, the step is
  retried, the order stays *Returning funds*, and the operator is told once per run.
- The platform keys are removed while orders are in custody: no settlement starts; the buyer's cancellation in custody is
  refused with "cancellation unavailable"; each tick logs it once; cancellations without custody keep working.
- The buyer cancels after the payment deadline and before the platform acts: allowed; whichever intent is accepted first
  names the cancellation (`BUYER_CANCELLATION` or `PAYMENT_TIMEOUT`).
- The resolve is sent twice: the network applies it once (research §5).
- Two tabs cancel at once: one intent; the other gets the same answer.

## Requirements *(mandatory)*

### Cancel before deposit (#75)

- **FR-001**: The buyer and the seller MAY cancel an order in `CREATED` with `POST /api/orders/{id}/cancel` (BR-11,
  OD-B01, B-3, S-3, #75).
- **FR-002**: A buyer's cancellation MUST carry the explicit declaration that they sent no money; the server refuses it
  without the declaration (`DECLARATION_MISSING`), whatever the screen did (BR-10, OD-B04, #75 Done when 1).
- **FR-003**: The declaration MUST be stored once per order with its text version, the buyer and the time, in the same
  database transaction that accepts the cancellation (#76, domain-model §2).
- **FR-004**: A cancellation MUST be refused while a `DEPLOY` or `FUND` of the order is sent and not ended by the network
  (`TRANSACTION_IN_FLIGHT`, #75).
- **FR-005**: With no escrow balance, and no deposit prepared that could still land, the order MUST move to `CANCELLED` at
  once and the offer's liquidity MUST return (domain-model §2).
- **FR-006**: With a deposit prepared and not sent, the cancellation MUST be accepted and lock the order; the seller's
  send is refused; the platform reads the balance only after that prepared deposit can no longer land.
- **FR-007**: With a positive balance, the order MUST be returned through US3 before it moves to `CANCELLED` (#75
  "return it first", escrow-integration §5). Which minimum applies to a tiny partial deposit:
  `[NEEDS CLARIFICATION: OD-B26]`.
- **FR-008**: A cancellation and a deposit at the same time MUST end in one consistent result (#75 Done when 2).

### Cancel in custody with declaration (#76)

- **FR-009**: Only the buyer MAY cancel in `IN_CUSTODY`, only before the payment notice, and only with the declaration
  (BR-10, BR-11, B-6). The seller MUST never cancel in custody (#76 Done when 1).
- **FR-010**: The cancellation MUST be refused while the buyer's notice is sent and not confirmed, or confirmed without its
  move (F-05).
- **FR-011**: Accepting it MUST set the settlement intent (`settlementIntent`, `settlementIntentAt`), which refuses every
  other build, send and move of the order until the order is `CANCELLED` (#76 Done when 3). Asking again returns the same
  settlement.
- **FR-012**: Repeated cancellations that cost the seller fees (G-15): `[NEEDS CLARIFICATION: OD-B24]`.

### Return funds through the settlement resolver (#77)

- **FR-013**: The platform wallet MUST sign `dispute` with reason `CANCELLATION <orderId>`; the settlement resolver MUST
  sign `resolve-dispute` with the whole on-chain balance to the order's seller (OD-T04, OD-T15, #77).
- **FR-014**: The domain MUST build the distribution from the order. Before signing, the server MUST decode the built
  transaction and sign only `dispute_escrow(platform, reason)` or `resolve_dispute(resolver, fee address, { seller:
  balance })` on the order's escrow; any other address, amount, function or contract is never signed and raises one
  integrity alert (BR-03, TW-ROLE-5, #77 Done when 2).
- **FR-015**: The balance MUST be read from the chain right before building the resolve. A resolve the network fails MUST
  be followed by a new read and a new build (#77).
- **FR-016**: When the chain reads the escrow already disputed and the cancellation goes on (research §8.3), the platform
  MUST skip its own dispute; when it reads `resolved`, it MUST go straight to the move.
- **FR-017**: Every step MUST resume after a failure or a crash from the rows and the chain, and no step that landed is
  repeated; only the network ends a transaction (#77 Done when 1, escrow-integration §6).
- **FR-018**: The order MUST move straight to `CANCELLED` only after the resolve's own transaction landed and a chain read
  shows the escrow resolved; the return and both fees MUST be money rows from its Horizon effects, to the stroop (OD-T11,
  F-13 FR-015, #77).
- **FR-019**: The history MUST never show `IN_DISPUTE` for a cancellation, and the platform's cancellation dispute MUST
  NOT create a `Dispute` row (#77 Done when 3, OD-T04).
- **FR-020**: A party's dispute that landed before the intent was accepted MUST win: the intent is dropped and the order
  goes `IN_DISPUTE` (`PARTY_DISPUTE`). One that landed after MUST be refused by the lock and alerted without a hold
  (OD-B19).

### Time limits (#78)

- **FR-021**: The scheduler MUST apply, with actor `platform`: no deposit by the deposit deadline (15 min) →
  `CANCELLED` (`DEPOSIT_TIMEOUT`); no payment notice by the payment deadline (the offer's window) → `CANCELLED`
  (`PAYMENT_TIMEOUT`); no confirmation by the confirmation deadline (60 min) → `IN_DISPUTE` (`CONFIRMATION_TIMEOUT`)
  (BR-08, BR-09, BR-12, OD-B02, P-4, P-5, P-6, #78).
- **FR-022**: Before the deposit timeout acts, every sent `FUND` MUST be confirmed by hash, and the timeout MUST wait
  while one is still open; a deposit sent before the deadline counts (escrow-integration §6).
- **FR-023**: Before the payment or confirmation timeout acts, `confirmOpenSteps` MUST run for the guarded step, and the
  timeout MUST wait while such a step is still sent, or confirmed without its move (F-05 FR-035).
- **FR-024**: Before acting, the timeout MUST also read the chain: the payment timeout waits while the escrow reads
  `payment_marked` for a notice not judged yet (it may come from a wallet, in time); the confirmation timeout does nothing
  if the escrow reads released, and skips its own dispute if it reads disputed.
- **FR-025**: A payment or deposit timeout with custody MUST return the funds through FR-013–FR-019, with intent
  `PAYMENT_TIMEOUT` or `DEPOSIT_TIMEOUT`.
- **FR-026**: The confirmation timeout MUST sign one `dispute` with reason `CONFIRMATION_TIMEOUT <orderId>` (platform
  wallet) and, once it landed and the chain reads disputed, move the order to `IN_DISPUTE` with a `Dispute` row opened by
  the platform, reason `CONFIRMATION_TIMEOUT`.
- **FR-027**: `PAYMENT_MARKED` MUST never move to `COMPLETED` or `CANCELLED` by time; nothing moves an order in
  `IN_DISPUTE` by time; no time limit starts on a held order (BR-12, BR-14, BR-08, OD-B20, #78 Done when 2 and 3).
- **FR-028**: Every action MUST be refused from its deadline on (OD-T05). A party's dispute in `IN_CUSTODY` after the
  payment deadline: `[NEEDS CLARIFICATION: OD-B25]`.
- **FR-029**: A settlement or timeout MUST NOT start when the platform keys are missing; the buyer's cancellation in
  custody is then refused as unavailable, and each run logs it once. A send refused for lack of XLM MUST be retried after
  the network ends it, and logged for the operator.
- **FR-030**: The scheduler MUST keep its budget of 30 Trustless Work calls per run. The limits step MUST take at most half
  of it, one step per order per visit, in a rotation, so no order starves and the closed share stays. With a tick every
  minute, at most 3 orders with an escrow due together and Trustless Work answering, a limit MUST be decided at the first
  tick after its deadline, and the order MUST reach `CANCELLED` within 3 more ticks (`IN_DISPUTE` within 2). Each further
  3 due orders may add one tick (research §7).

### Screens (#79)

- **FR-031**: The cancellation dialog MUST show the declaration as an explicit, unchecked box for the buyer, with the text
  "I have not sent any money to the seller for this order." (version `v1`); the send button stays disabled until it is
  ticked. The seller's dialog in `CREATED` has no declaration (#79).
- **FR-032**: When USDC will return, the dialog MUST say that the seller gets it back minus the Trustless Work fee and the
  platform fee, with the order's percentages and the estimated amounts (BR-02, OD-B12, #79). With nothing deposited it says
  no funds move.
- **FR-033**: Each waiting state MUST show a countdown to its deadline, from the server's clock, and say what happens at
  the end: `CREATED` "If the USDC is not deposited in time, the order is cancelled."; `IN_CUSTODY` "If you do not mark
  paid in time, the order is cancelled and the USDC returns to the seller, minus fees." (buyer) / "If the buyer does not
  mark paid in time, the order is cancelled and your USDC returns, minus fees." (seller); `PAYMENT_MARKED` "If the seller
  does not confirm in time, the order goes to dispute and an arbiter decides." (#79 Done when 1). At zero it says the time
  is over and the platform is closing the order.
- **FR-034**: The countdown MUST warn in its last 5 minutes. It MUST NOT be announced every second: screen readers hear
  the warning once and the end once (#79 Done when 2).
- **FR-035**: While a settlement runs, both MUST see *Returning funds* with no action, and the buyer a warning not to pay
  (#79).
- **FR-036**: A `CANCELLED` order MUST say who or what cancelled it: "Cancelled by the buyer", "Cancelled by the seller",
  "Cancelled: no deposit in time", "Cancelled: not paid in time", or "Cancelled by the arbiter" (F-07); and show the
  returned amount and both fees from the money rows, with transaction links. An order in dispute by time says "In
  dispute: not confirmed in time" (#79, app-flow §5).

### Shared

- **FR-037**: Every F-06 transaction MUST use the F-04 pipeline (build, write-ahead, send, confirm by hash) and the F-13
  confirmation (`confirmEscrowTransaction`, `reconcileOrder`). No second pipeline.
- **FR-038**: Every state change MUST go through `moveOrder`, with actor and reason in the history (BR-16).
- **FR-039**: The platform keys MUST be read only by the platform signer and never logged, returned or stored (ENV,
  Constitution V).
- **FR-040**: The docs that describe these flows MUST be updated with what changed, including the four Trustless Work
  codes measured (research §10).

### Key Entities

- **Order**: existing. `settlementIntent` and `settlementIntentAt` lock it while funds return; the three deadlines drive
  the limits.
- **CancellationDeclaration**: existing. One per order: buyer, text version, time.
- **EscrowTransaction**: existing rows for `DISPUTE` (signer the platform wallet) and `RESOLVE_DISPUTE` (signer the
  settlement resolver), `requestedById` null.
- **MoneyMovement**: existing kinds `RETURN_TO_SELLER`, `PROTOCOL_FEE`, `PLATFORM_FEE`.
- **Dispute**: existing. One row for the confirmation timeout (reason `CONFIRMATION_TIMEOUT`, opened by `PLATFORM`).
- **OrderTransition**: existing reasons `BUYER_CANCELLATION`, `SELLER_CANCELLATION`, `DEPOSIT_TIMEOUT`, `PAYMENT_TIMEOUT`,
  `CONFIRMATION_TIMEOUT`.

## Owner decisions

### OD-B24: Repeated cancellations that cost the seller fees (G-15)

Each cancellation with custody and each payment timeout costs the seller 0.3 % + the platform fee (1.3 % today) plus
about 0.06 XLM of deposit fees (research §9). A buyer can repeat it at no cost.

- A. Disclosure only (today). No code. Nothing limits repeats.
- B. **Recommended.** A user whose custody orders were cancelled by them or by a payment timeout 3 times in 24 hours
  cannot be the buyer of a new order for 24 hours. Small change, no migration. A new wallet escapes it.
- C. The platform refunds its own fee to the seller. Medium change, amends BR-02. The platform pays for abuse.

### OD-B25: A party's dispute in `IN_CUSTODY` after the payment deadline

Between the deadline and the platform's action (up to a few minutes), the code still lets a party open a dispute, and
then the seller's USDC waits for the arbiter instead of returning.

- A. **Recommended.** From the payment deadline on, a dispute in `IN_CUSTODY` is refused; one from a wallet is alerted
  without a hold, and the payment timeout returns the USDC. Deterministic, matches BR-09. A buyer who paid and did not mark
  paid in time loses the arbiter.
- B. A dispute stays allowed until the platform's own dispute lands (today's code). Whoever is faster wins.

### OD-B26: Deposits on a cancelled or cancelling order

A partial deposit at cancellation, or a deposit that arrives after the order is `CANCELLED`. BR-02's minimum (0.01) and
7-day watch speak only of completed orders.

- A. **Recommended.** The same rule as a completed order: returned to the seller, minus fees, when it is at least 0.01
  and arrives within 7 days after the order is closed; a smaller or later one needs an operator. After a resolve the return
  is one `withdraw-remaining-funds`; on an escrow never disputed it takes a dispute and a resolve. Amends BR-02.
- B. Return any positive balance found at cancellation; anything that arrives after `CANCELLED` needs an operator.
- C. Nothing automatic after `CANCELLED`, and the 0.01 minimum also at cancellation.

## Success Criteria *(mandatory)*

- **SC-001**: On testnet, in every cancellation with custody (buyer cancellation, payment timeout, deposit timeout with
  a partial deposit), the seller receives the balance minus both fees, to the stroop, and the money rows add up (#74 Done
  when 2).
- **SC-002**: Tests with a controlled clock cover just before, at and after each deadline; none moves `PAYMENT_MARKED` to
  `COMPLETED` or `CANCELLED`, and none moves `IN_DISPUTE` (#74 Done when 3, #78).
- **SC-003**: With no page open, each limit acts within the bound of FR-030 (#74 Done when 1).
- **SC-004**: A test stops the process after each settlement step and the next run finishes it without repeating a
  landed step (#77).
- **SC-005**: A signer test refuses every address but the seller's, and every call but the two allowed (#77).
- **SC-006**: No request without the declaration cancels as the buyer; no request cancels as the seller in custody.
- **SC-007**: axe reports no violation on the cancel dialog and the countdown at 1280 and 390 px, light and dark; the
  countdown's live region fires at most twice per deadline.

## Assumptions

- F-05 (`confirmOpenSteps`, the platform signer) and F-13 (scheduler, reconciliation, holds) are merged on `develop`.
- The platform wallet and the settlement resolver hold XLM on testnet (research §6).
- Cancellation texts are English, like the rest of the app.

## Out of Scope

Partial refunds, extending deadlines, penalties (#74). The arbiter's decisions and the dispute screens (F-07). Mainnet
key custody (OD-T13) and network fees (OD-T17).

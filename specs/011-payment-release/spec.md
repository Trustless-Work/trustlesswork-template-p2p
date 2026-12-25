# Feature Specification: Payment, chat and release (F-05)

**Feature Branch**: `011-payment-release`

**Created**: 2026-12-25

**Status**: Draft — three questions wait for the owner (marked `[NEEDS CLARIFICATION: OD-B21]`, `OD-B22`, `OD-B23`;
options in `research.md` §9). They block `/speckit.plan` only for the parts they touch; the plan states the recommended default
for each so the rest can proceed.

**Input**: Epic #67 "[Epic F-05] Payment, chat and release" and its sub-issues #68–#73: complete the happy path. The
buyer pays outside the app and the seller releases the USDC.

## Clarifications

### Session 2026-12-25

The gaps below had a reasonable default, taken without asking. They are open to correction in review:

- Q: Can someone move funds by saying "I paid"? → A: Never. A payment notice and a receipt are signals (BR-05). The
  escrow stays funded and unreleased until the seller signs the release (OD-T03).
- Q: What does the buyer put on-chain with the notice? → A: Only the status `payment_marked` on milestone 0 and, when
  they attached a receipt, the opaque id of their latest receipt (`p2p-evidence:<uuid>`). No file, no bank reference,
  no name and no text goes on-chain (OD-T14, OD-B14).
- Q: A notice or a release sent before its deadline, but confirmed by the network after it? → A: It counts by the time
  it was sent: the moment the server recorded it as sent (write-ahead `submittedAt`), or the ledger close time for an
  action done directly in a wallet. A transaction sent after the deadline is refused before it reaches the network.
- Q: What reference does the buyer write in the bank transfer? → A: A short code from the **random end** of the order's
  id: its last 8 hex characters, upper case, shown as `XXXX-XXXX`. It identifies the order without revealing anything.
  The start of the id is a timestamp (uuid v7), shared by every order created within about 65 seconds, so it cannot be
  used. The odds of two open orders of one seller sharing a code are in `research.md` §5 (about 1 in 870,000 with 100
  open orders).
- Q: Who sees the seller's payment details? → A: The order's buyer, from `IN_CUSTODY` on (OD-B09), from the copy frozen
  into the order when it was created (BR-07). Never in `CREATED`, never to anyone else, never inside an offer. The
  seller sees, in the order, the same copy: which of their accounts the buyer received. Until when the buyer keeps
  seeing them is an owner question (`OD-B21`).
- Q: Which receipt id goes on-chain if the buyer attached several? → A: The latest one. All of them stay in the
  order's evidence.
- Q: Can the seller release in `IN_CUSTODY`, before the notice? → A: No. The release needs `PAYMENT_MARKED`
  (business-context §5). A seller who got the money early waits for the notice or for the payment deadline (F-06).
- Q: The release answers `ESCROW_ALREADY_RELEASED`? → A: The escrow was released, by this transaction or by another.
  The platform reads the chain: if the release is real, the order ends `COMPLETED` with its money rows, whether it
  came from this transaction or from the seller's wallet directly (verified as F-13 does).
- Q: Is there one more way to send transactions for F-05? → A: No. Every F-05 transaction goes through the F-04 pipeline
  (build, write-ahead, send, confirm by hash) and is confirmed by the F-13 routine (`reconcileOrder`). The excess return
  is signed on the server by the settlement resolver, and still uses the same rows and the same confirmation.
- Q: Does the excess return charge fees? → A: Yes, both fees, and the seller bears them (OD-B17, TW-FEE-3). The seller
  was told before depositing (F-04).
- Q: The order is on hold (OD-B19)? → A: No F-05 action starts on it, and nothing automatic runs (no excess return).
  The chat and reading the order keep working.
- Q: How often may a person write in the chat? → A: At most 10 messages per minute per person and order; more is
  refused with a time to wait.
- Q: Does the arbiter read the chat? → A: Only while the order is `IN_DISPUTE`; read-only.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The buyer knows where and how much to pay (Priority: P1)

When the seller's USDC is in custody, the buyer sees the seller's payment details, the exact amount, the reference to
use, and how much time is left. Nobody else sees those details, and nobody sees them earlier.

**Why this priority**: without it, nobody can pay. It is also the main privacy rule of the product (BR-01, OD-B09).

**Independent Test**: create an order, deposit, and ask for the details as the buyer, the seller, a stranger and the
arbiter, in each state.

**Acceptance Scenarios**:

1. **Given** an order in `IN_CUSTODY`, **When** its buyer opens it, **Then** they see the account details, the fiat
   amount, the reference, copy buttons for each, and the time left to pay.
2. **Given** an order in `CREATED`, **When** anyone asks for the details, **Then** nothing is returned.
3. **Given** a stranger, the arbiter or the seller asking through the buyer's route, **Then** they get "not found"
   (stranger) or a refusal, and no detail.
4. **Given** the buyer opens the details for the first time, **Then** the reveal is written once to the audit log;
   later views add nothing.
5. **Given** the seller opens the order in `IN_CUSTODY`, **Then** they see which of their accounts the buyer received.

---

### User Story 2 - The buyer tells the seller they paid (Priority: P1)

After paying, the buyer may attach a receipt or a bank reference, then signs *I have paid*. Once the network confirms
it, the order shows `PAYMENT_MARKED` and the seller has 60 minutes to confirm.

**Why this priority**: it is the step that hands the deal to the seller (BR-05, OD-T14).

**Independent Test**: on testnet, the buyer marks paid with and without a receipt; read the escrow (milestone 0 status
`payment_marked`, balance unchanged, not released) and the order.

**Acceptance Scenarios**:

1. **Given** `IN_CUSTODY` before the payment deadline, **When** the buyer signs, **Then** after confirmation the order
   is `PAYMENT_MARKED`, the confirmation deadline is 60 minutes after, and the escrow is still funded and unreleased.
2. **Given** a receipt was attached, **Then** only its opaque id is in the on-chain notice.
3. **Given** the buyer attached a receipt and did not sign, **Then** the order stays `IN_CUSTODY`.
4. **Given** the payment deadline passed, **Then** *I have paid* is refused before anything is signed.
5. **Given** the buyer signed before the deadline and the network confirmed after it, **Then** the notice counts.
6. **Given** the seller, the arbiter or a stranger, **Then** they cannot mark paid.

---

### User Story 3 - The seller confirms and releases in one step (Priority: P1)

The seller checks their own bank account and signs *Confirm and release*. The buyer receives the order amount minus the
fees; the order ends `COMPLETED`, with the payout and the fees recorded.

**Why this priority**: it is the end of a normal trade (BR-04, BR-06, OD-T03).

**Independent Test**: on testnet, release a marked order; check the buyer's net amount, the fee receivers, the money
rows and the final state.

**Acceptance Scenarios**:

1. **Given** `PAYMENT_MARKED`, **When** the seller opens the release, **Then** they are told it cannot be undone and to
   check their bank account, not the receipt.
2. **Given** the seller signs, **Then** the order becomes `COMPLETED` only after a chain read shows the escrow released.
3. **Given** the release is confirmed, **Then** the payout to the buyer and both fees are money rows, and their sum is
   the order amount.
4. **Given** any state other than `PAYMENT_MARKED`, or anyone but the seller, **Then** the release is refused.
5. **Given** Trustless Work answers `ESCROW_ALREADY_RELEASED`, **Then** the order still ends in the state the chain
   shows: `COMPLETED` if released.
6. **Given** the confirmation deadline passed, **Then** the release is refused before anything is signed
   (`DEADLINE_PASSED`).
7. **Given** the seller signed before the confirmation deadline and the network confirmed after it, **Then** the release
   counts and the order ends `COMPLETED`, not `IN_DISPUTE`.

---

### User Story 4 - The seller gets back anything sent above the order amount (Priority: P2)

If the escrow still holds USDC after the release, the platform returns it to the seller, minus the fees, without anyone
having to ask.

**Why this priority**: it is rare (deposits go through the page), but money must never stay stranded (BR-02, TW-LC-5).

**Independent Test**: deposit 105 for an order of 100 on testnet, release, and watch the excess come back to the seller.

**Acceptance Scenarios**:

1. **Given** a released order with a remaining balance above the minimum, **Then** the settlement resolver returns it
   to the seller, and the return and its fees are money rows.
2. **Given** the return fails or the network is slow, **Then** the scheduler tries again until it is confirmed.
3. **Given** the order is not settled, or is on hold, **Then** no return starts.
4. **Given** any return, **Then** it pays only the order's seller.

---

### User Story 5 - The parties talk inside the order (Priority: P2)

Buyer and seller exchange short text messages in the order room. During a dispute the arbiter can read them.

**Why this priority**: the parties need to coordinate the payment without leaving the app (OD-B11).

**Independent Test**: two sessions write; a third and the arbiter read in each state; a script in a message shows as text.

**Acceptance Scenarios**:

1. **Given** an active order, **When** a party sends text up to 1000 characters, **Then** both see it within seconds.
2. **Given** a closed order, **Then** the chat is read-only.
3. **Given** a message with HTML or a link, **Then** it shows as plain text and the link is not clickable.
4. **Given** a party sends more than the limit, **Then** the extra message is refused with a time to wait.
5. **Given** the order is `IN_DISPUTE`, **Then** the arbiter reads the chat and cannot write. In other states the
   arbiter gets nothing.
6. **Given** a new message arrives from the other party, **Then** screen readers announce it.

---

### User Story 6 - Each person sees the one thing to do now (Priority: P1)

The order room shows, for each role and state, one primary action and what the other side is doing (app-flow §5), and
a result screen at the end.

**Why this priority**: it ties the steps above into a trade people can finish.

**Independent Test**: walk a full trade on testnet in two browsers, from offer to `COMPLETED`, at desktop and 390 px.

**Acceptance Scenarios**:

1. **Given** each state and role of app-flow §5, **Then** the screen matches it, with one primary action.
2. **Given** `COMPLETED`, **Then** both see gross, fees, net and links to the transactions.

### Edge Cases

- The buyer signs *I have paid* and the payment timeout (F-06) runs while it is in flight: F-06 first confirms the
  submitted notice; if it landed before the deadline, the order is `PAYMENT_MARKED`, not cancelled.
- The seller signs *Confirm and release* and the confirmation timeout (F-06) runs while it is in flight: F-06 first
  confirms the submitted release; if it landed before the deadline, the order is `COMPLETED`. Otherwise the USDC would be
  paid out while the order goes to `IN_DISPUTE`.
- The notice and a dispute both land on the chain before the platform reads either: they are applied in ledger order,
  so the order goes `PAYMENT_MARKED`, then `IN_DISPUTE`, and both are in the history. A step is verified by its own
  transaction, never by the absence of later steps.
- A notice or release is found on the network (`CONFIRMED`) but its effect cannot be applied yet (the order is held, a
  read fails, an earlier step is not applied yet): the transaction stays `CONFIRMED` with its effect pending, and the
  repair step of `reconcileOrder` applies it later, on a webhook or the next scheduler tick, with no page open.
- The buyer changes the milestone status from their wallet to something other than `payment_marked`: an integrity alert,
  no transition and no hold (F-13, OD-B19).
- The seller releases from their wallet, outside the app: verified on the chain and accepted as if sent from the app.
- A deposit lands on the escrow after the release: it is excess, returned to the seller if above the minimum.
- A tiny excess below the minimum: it stays in the escrow and is visible to the operator (`OD-B22`).
- The order is put on hold between building and sending: the send is refused (`409 ORDER_ON_HOLD`).
- The release is confirmed but the Horizon effects are not readable yet: the transaction stays open until they are; a
  mismatch raises `MONEY_MISMATCH` (F-13).
- Two tabs click *Confirm and release*: one transaction is built and sent; the other gets the same build.
- The chat poll runs while the order closes: the next poll shows it read-only.
- A message with only spaces, or with invisible or direction characters: refused, or cleaned like evidence text.

## Requirements *(mandatory)*

### Payment details (#68)

- **FR-001**: The order's buyer MUST get the order's frozen payment details only when the order is `IN_CUSTODY` or
  later `[NEEDS CLARIFICATION: OD-B21 — until which state]`, decrypted on the server (BR-01, OD-B09, B-4).
- **FR-002**: No route MAY return the details for an order in `CREATED`, to anyone but the buyer and the seller, or
  inside an offer (#68 Done when 1).
- **FR-003**: The first reveal to the buyer MUST be written once to the audit log, without the details (#68).
- **FR-004**: The seller MUST see, in the order, which of their accounts the buyer received (#68 Done when 2).
- **FR-005**: The buyer's view MUST show the fiat amount, the reference, copy buttons and the time left to pay (#68).
  The reference MUST come from the random part of the order's id (its last 8 hex characters, `XXXX-XXXX`), so orders
  created in the same second get different references; never from its timestamp part.

### Mark as paid (#69)

- **FR-006**: Only the buyer MAY mark paid, only in `IN_CUSTODY`, only before the payment deadline (BR-05, OD-T14, B-5).
- **FR-007**: Marking paid MUST be the buyer's signature of `change-milestone-status` index 0 to `payment_marked`,
  built and sent through the F-04 pipeline; the receipt, if any, goes on-chain only as its opaque id (OD-B14).
- **FR-008**: Attaching a receipt MUST NOT move the order: without the signature it stays `IN_CUSTODY` (#69 Done when 3).
- **FR-009**: The order MUST move to `PAYMENT_MARKED` only after the notice's own transaction is found successful on the
  network, and then start the 60-minute confirmation limit (BR-05, `CONFIRMATION_WINDOW_MINUTES`). For a notice the app
  built, the hash proves the operation (index 0 → `payment_marked`, signed by the buyer); for one sent from a wallet,
  the landed transaction is decoded and checked (FR-033).
- **FR-010**: Marking paid MUST NOT change the escrow's balance or release state (#69 Done when 2).

### Confirm and release (#70)

- **FR-011**: Only the seller MAY release, only in `PAYMENT_MARKED` (BR-04, OD-T03, S-5).
- **FR-012**: Before signing, the screen MUST say that it cannot be undone and to check the bank account, not the
  receipt (BR-05, BR-06).
- **FR-013**: The release MUST be one `approve-and-release-milestones` `[0]` signed by the seller, through the F-04
  pipeline, on the single-release path (TW-SDK-4).
- **FR-014**: The order MUST move to `COMPLETED` only after the release's own transaction is found successful and a
  chain-authoritative read shows the escrow released with the seller's approval (OD-T11). Both facts only ever become
  true, so a later step cannot make this check fail.
- **FR-015**: The payout and both fees MUST be money rows, from the Horizon effects of the release, checked to the stroop
  against the order's settlement (F-13 FR-015); the buyer's net plus the fees equals the order amount (#70 Done when 2).
- **FR-016**: `ESCROW_ALREADY_RELEASED` MUST end in the state the chain shows (#70 Done when 3).

### Excess (#71)

- **FR-017**: After a release is confirmed, if the escrow still holds the order's asset above the minimum
  `[NEEDS CLARIFICATION: OD-B22 — minimum]`, the platform MUST return all of it to the order's seller with
  `withdraw-remaining-funds`, signed by the settlement resolver (P-8, TW-LC-5).
- **FR-018**: The return MUST never start before the release is confirmed and the chain reads released, MUST pay only the
  order's seller, and MUST NOT start on a held order (#71 Done when 2, OD-B20).
- **FR-019**: Both fees apply to the return and the seller bears them (OD-B17, TW-FEE-3); the return and its fees are
  money rows.
- **FR-020**: A return that fails or is not confirmed MUST be tried again by the scheduler, idempotently, while the
  balance remains; the platform MUST keep checking a completed order for late deposits for
  `[NEEDS CLARIFICATION: OD-B23 — how long]`.

### Chat (#72)

- **FR-021**: Only the buyer and the seller MAY write, only while the order is not `COMPLETED` or `CANCELLED`; afterwards
  the chat is read-only (OD-B11, B-9, S-8).
- **FR-022**: A message MUST be plain text of 1 to 1000 characters after cleaning (control and direction characters
  removed, spaces collapsed); it is shown as text, never as HTML, and links are not clickable.
- **FR-023**: A person MUST NOT send more than 10 messages per minute in one order; the refusal says when to retry.
- **FR-024**: The arbiter MAY read the chat only while the order is `IN_DISPUTE`; anyone else gets "not found".
- **FR-025**: Messages MUST load in pages, oldest first in each page: the latest page first, older pages on request
  (`before`), new ones by polling (`after`) while the order room is visible. Every message stays reachable, also for
  the arbiter in a dispute.
- **FR-026**: New messages from the other party MUST be announced to screen readers.
- **FR-027**: Chat text MUST NOT be logged or written to the audit log (data-model §3).

### Screens (#73)

- **FR-028**: Each state and role of app-flow §5 MUST show its own content and exactly one primary action.
- **FR-029**: Every signature MUST show its phases (preparing, sign in wallet, sending, confirming); the state changes
  only when the server confirms it.
- **FR-030**: The result screen MUST show gross, fees, net and links to each transaction, from the money rows.

### Shared

- **FR-031**: A notice or release sent before its deadline MUST count by the time it was sent, even if confirmed later;
  one sent after it MUST be refused before it reaches the network.
- **FR-032**: Every F-05 transaction MUST use the F-04 pipeline and be confirmed by `confirmEscrowTransaction` /
  `reconcileOrder`. No second pipeline (F-13 FR-001).
- **FR-033**: `MARK_PAID` and `APPROVE_AND_RELEASE` MUST join `F13_VERIFIED_STEPS`, each with a chain verifier, so the
  same action done directly in a wallet is accepted only when the chain shows it (G-14). A verifier checks the effect of
  the step itself (its landed transaction, plus facts that only ever become true), never the absence of later steps.
- **FR-034**: No F-05 action MAY start on a held order (`409 ORDER_ON_HOLD`, OD-B19).
- **FR-035**: Before a timeout acts, F-06 MUST first confirm the order's `SUBMITTED` transaction of the step that the
  deadline guards: `MARK_PAID` before the payment timeout, `APPROVE_AND_RELEASE` before the confirmation timeout, like the
  deposit timeout does for `FUND` (FR-031). F-05 provides the function; F-06 calls it.
- **FR-036**: The steps of an order (its own transactions and adopted outside actions) MUST be applied in ledger order.
  A step whose state rule fails only because an earlier step is not applied yet stays pending; it is not an alert.
- **FR-037**: A `CONFIRMED` `MARK_PAID` or `APPROVE_AND_RELEASE` whose effect is not applied yet MUST be applied later
  without a page open, by the repair step of `reconcileOrder` (webhook and scheduler; F-13 #59 T046). "Applied" means an
  `OrderTransition` exists with that transaction's id (and, for a release, its money rows or its `MONEY_MISMATCH` alert).

### Key Entities

- **Order**: existing. Its frozen `paymentDetailsCiphertext`, `paymentDeadlineAt` and `confirmationDeadlineAt` drive
  #68 and #69.
- **EscrowTransaction**: existing rows for `MARK_PAID`, `APPROVE_AND_RELEASE` (signer buyer or seller) and
  `WITHDRAW_EXCESS` (signer the platform's settlement resolver).
- **MoneyMovement**: existing kinds `PAYOUT_TO_BUYER`, `EXCESS_TO_SELLER`, `PROTOCOL_FEE`, `PLATFORM_FEE`.
- **ChatMessage**: existing table (order, author, body ≤ 1000, time).
- **AuditLog**: `payment_details.reveal`, once per order.

## Success Criteria *(mandatory)*

- **SC-001**: Two people complete a full trade on testnet, from offer to `COMPLETED`, in the browser (#67 Done when 1).
- **SC-002**: No test or E2E step can move funds with a notice or a receipt alone (#67 Done when 2).
- **SC-003**: For a released order, payout + protocol fee + platform fee = order amount, to the stroop.
- **SC-004**: With 105 deposited for 100, the seller recovers the excess minus its fees, with no action from anyone.
- **SC-005**: No answer for an order in `CREATED`, or to a third party, contains any payment detail (searched by value).
- **SC-006**: A message `<script>alert(1)</script>` shows as that text; axe reports no violation in the room at 1280 and
  390 px, light and dark.

## Assumptions

- F-13's scheduler (#58) exists before #71 is built: the excess retries run in its tick.
- The order's payment details were frozen at order creation (F-03), so a later edit of the account changes nothing.
- The buyer and the seller sign with Cavos; the server never holds their keys.

## Out of Scope

Checking bank payments, chat attachments, notifications, reopening orders (#67). Cancellations and time limits (F-06).
Disputes and the arbiter console (F-07).

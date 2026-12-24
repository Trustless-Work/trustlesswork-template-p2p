# Feature Specification: Custody (F-04)

**Feature Branch**: `008-custody`

**Created**: 2026-12-24

**Status**: Draft

**Input**: Epic #45 "[Epic F-04] Custody" and its sub-issues #46–#52: move the seller's USDC into a Trustless Work escrow and
prove it on-chain before the buyer pays.

## Clarifications

### Session 2026-12-24

No business decision is open (`decisions.md`). These gaps had a reasonable default, taken without asking the owner. They are
open to correction in review:

- Q: Who are the four platform addresses? → A: Platform wallet, settlement resolver, admin and arbiter. All four must be valid, pairwise distinct, and never a party (TW-ROLE-1, TW-ROLE-2, `OD-B06`).
- Q: May the app start without them? → A: Yes, like it starts without a Cavos App ID. The escrow settings are one group: all or none. With none, the deposit is unavailable and the order page says so. With some, or with repeated or invalid ones, the app does not start and names the variable.
- Q: Which platform wallet needs a USDC trustline? → A: The platform wallet, which receives the fee (TW-ENV-6). The settlement resolver and the admin never hold the asset. The wallet command opens it, and creating an order checks it, with the buyer's.
- Q: "The wallets work in a real deploy" (#47): a deployed app or a deployed escrow? → A: A real escrow on testnet whose roles hold these wallets. Deploying the app is F-12 (#93).
- Q: When does the deposit window start, and what counts as "in time"? → A: It starts when the order is created and covers both signatures (`OD-B02`, 15 minutes). An action counts at the moment the platform sent it to the network, even if the network confirms it later (F-03 rule). Nothing new is prepared or sent from the deadline on.
- Q: The network does not answer after sending. May the seller try again? → A: Not until the platform knows the fate of what it sent, by its hash. Until then the step shows "confirming". A transaction may be prepared again only when the network itself shows it can no longer land: it has closed a ledger after the transaction's validity time and does not have it. The platform's own clock never decides.
- Q: Trustless Work says it is busy when the seller sends? → A: The page sends the same approval again, without asking for a new one, while it is valid. If it stops being valid, the seller approves a new one. If the deposit window ends before anything was sent, the deposit was not in time.
- Q: Trustless Work refuses a transaction. Is it failed? → A: No. A refusal never ends a transaction: the seller keeps a signed approval that can still become valid until it expires. It is failed only when the network says it failed; otherwise it stays "confirming" until it lands or the network shows it expired (minutes). The seller sees the reason Trustless Work gave and that a new approval is possible once this one expires. (Amended 2026-12-24 after the #48 review: the earlier answer allowed "failed" when the network did not have it.)
- Q: Do deposits by other people help? → A: No. Only the seller's own deposits count toward the amount. Others neither count nor block (escrow-integration §7). They are excess, returned later (F-05, F-06).
- Q: What happens to a deposit that fails a check? → A: The order stays `CREATED`, the reason is recorded, and the seller sees what is wrong. A check that fails only because the data is not up to date yet is "still confirming", not a failure.
- Q: Does the buyer see the payment details when the order reaches `IN_CUSTODY` (#50)? → A: This feature makes `IN_CUSTODY` reachable only with proof, so that gate is the only one. Showing the details is F-05 (#68, `OD-B09`). No answer of this feature contains them.
- Q: Who may read the escrow panel? → A: The order's buyer and seller, and the arbiter only when the order is or was disputed, as for the order itself (F-03). Anyone else gets the answer of an order that does not exist.
- Q: What does the escrow panel show while the escrow does not exist yet? → A: That there is no escrow until the seller deposits.
- Q: May a seller deposit while the buyer can no longer receive USDC? → A: No. The escrow would be refused. The seller is told, and the order waits for a cancellation (F-06).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Deposit into custody (Priority: P1)

The seller of a `CREATED` order puts the USDC into an escrow with two approvals in their wallet, and the order moves to
`IN_CUSTODY` once the platform has proved the deposit.

**Why this priority**: without custody the buyer must not pay (BR-01); no later step exists without it.

**Independent Test**: on testnet, a seller deposits on a new order and the order reaches `IN_CUSTODY`; the escrow on the explorer
holds the amount with the roles of the order.

**Acceptance Scenarios**:

1. **Given** a `CREATED` order in time, **When** the seller opens it, **Then** they see three steps (create the escrow, deposit, verify) and why there are two approvals.
2. **Given** the seller lacks XLM, USDC or the trustline, **Then** the platform says which one and how to fix it before asking for any approval.
3. **Given** the seller approves the first request, **When** the escrow exists, **Then** the second request asks for the deposit of the exact order amount.
4. **Given** the seller rejects the second request, **When** they come back later in time, **Then** they continue with the same escrow.
5. **Given** a confirmed deposit that passes every check, **Then** the order is `IN_CUSTODY` and the payment window starts.
6. **Given** any step, **When** the seller reloads, **Then** the page continues where the server is.
7. **Given** the deadline has passed, **Then** nothing new is prepared or sent.

---

### User Story 2 - Trust that the asset is in custody (Priority: P1)

The platform moves the order only with proof read from the chain, never on anyone's word.

**Why this priority**: custody bugs move real money irreversibly (Constitution VII).

**Independent Test**: try every check of the deposit with data that fails it; the order never leaves `CREATED`.

**Acceptance Scenarios**:

1. **Given** an escrow that differs from the order in any role, amount, fee, asset, milestone or identifier, **Then** the order stays `CREATED` and the reason is recorded.
2. **Given** seller deposits below the amount, **Then** the order stays `CREATED`; with deposits from others, they neither count nor block.
3. **Given** an altered, foreign, wrongly signed, wrapped, expired or repeated transaction, **Then** the platform refuses to send it.
4. **Given** the answer of the network alone, **Then** the order does not move.
5. **Given** the network fails after sending, **Then** the platform finds out what happened before allowing a new attempt, and the action never happens twice.

---

### User Story 3 - Follow the deposit as the buyer (Priority: P2)

The buyer sees that the deposit is in progress and when custody is proved.

**Independent Test**: open the order as buyer during each deposit step.

**Acceptance Scenarios**:

1. **Given** the seller is depositing, **Then** the buyer sees it in progress, and nothing tells them to pay.
2. **Given** custody is proved, **Then** the buyer sees `IN_CUSTODY` without reloading.

---

### User Story 4 - See the escrow (Priority: P2)

Buyer, seller and, in a dispute, the arbiter see the live escrow: status, amount, balance, milestone, roles with readable names,
deposits, and links to the escrow viewer and the explorer.

**Independent Test**: open the panel of an order in custody and compare it with the escrow viewer.

**Acceptance Scenarios**:

1. **Given** an order with an escrow, **When** a party opens it, **Then** the panel shows the live data from its source.
2. **Given** the source does not answer, **Then** only the panel shows an error with a retry.
3. **Given** any other person, **Then** the panel does not exist for them.

---

### User Story 5 - Prepare the platform wallets (Priority: P1)

An operator creates the platform wallets with one command and the app refuses a wrong configuration.

**Independent Test**: run the command on testnet, paste its lines, start the app; then repeat an address and start again.

**Acceptance Scenarios**:

1. **Given** testnet, **When** the operator runs the command, **Then** three funded wallets exist, the platform wallet can hold USDC, and the lines to paste are printed once, with the advice to keep the admin secret offline.
2. **Given** any other network, **Then** the command refuses.
3. **Given** repeated or invalid platform addresses, **Then** the app stops with a message naming the variable.

### Edge Cases

- The seller's second tab prepares a deposit too: only one transaction of the order can be sent at a time, and only one escrow can exist.
- The prepared transaction expires before the approval: it is prepared again; the first can no longer land.
- The network answers late or never after sending: the step stays "confirming" until the platform finds the transaction by its hash, or the network shows it can no longer land; a lagging source keeps it "confirming".
- Trustless Work is busy: the same approval is sent again; no second approval while it is valid.
- The same confirmation arrives twice, from the page and later from F-13: the order moves once.
- The deposit was sent in time and is confirmed after the deadline: it counts.
- Someone sends dust or more USDC to the escrow: it does not block; it is excess.
- The escrow data is not up to date yet: "still confirming", never a failure.
- Trustless Work rate-limits, times out or answers an unexpected shape: the step fails safely with a clear message; nothing moves.
- The buyer removed their USDC trustline after the order: the escrow cannot be created; the seller is told.
- The source of the escrow is down: only the panel shows an error; the order page still works.

## Requirements *(mandatory)*

### Trustless Work access (#46)

- **FR-001**: Every call to Trustless Work MUST happen on the server, through one place, with a time limit (#46, `OD-T10`, TW-SDK-1, TW-SDK-2).
- **FR-002**: Every answer MUST be checked against its expected shape; an unexpected one MUST fail safely (#46, G-12).
- **FR-003**: Errors MUST be told apart by their stable code, keep the support trace, and never reach the browser raw (#46, TW-API-5, TW-SDK-6).
- **FR-004**: Amounts MUST be converted between the app and Trustless Work in that one place, without losing precision (#46, TW-API-6, RD-09).
- **FR-005**: The client library MUST be pinned to one exact version, and the single-release approve-and-release action MUST be reachable even though the library lacks it (#46, TW-SDK-4, G-10).
- **FR-006**: The API key and the platform keys MUST never reach the browser (#45, #46, TW-SDK-7).
- **FR-007**: Whether fees apply to withdrawing remaining funds, and how each fee rounds, MUST be measured on testnet and recorded before this feature ships (G-11, TW-FEE-3, TW-FEE-5).

### Platform wallets (#47)

- **FR-008**: One command MUST create the platform wallet, settlement resolver and admin on testnet only, fund them, give the platform wallet a USDC trustline, print the settings once and write nothing to the repository (#47, TW-ENV-6, `OD-T08`).
- **FR-009**: The app MUST refuse to start when the four platform addresses are invalid, repeated, or only partly set (#47, TW-ROLE-1, TW-ROLE-2).
- **FR-010**: No order MUST be created when a party is any platform address, or the platform wallet cannot hold the asset (#47, escrow-integration §2, `OD-B06`).

### Transactions (#48)

- **FR-011**: A transaction MUST be prepared only for a party allowed to act, in an allowed state, in time, and while no other transaction of the order is being sent (#48, domain-model §4, BR-03).
- **FR-012**: The platform MUST send only a signed transaction that is exactly the one it prepared for that order and that signer: not altered, not wrapped by another, not expired, not sent before (#48, P-2, Constitution VII, TW-TX-1, TW-TX-6, TW-TX-7).
- **FR-013**: The answer to sending MUST never change the order state (#48, BR-01, `OD-T11`).
- **FR-014**: When the outcome of sending is unknown, the platform MUST find it by the transaction hash before allowing a new attempt; a transaction MUST count as dead only when the network shows a ledger after its validity time without it, never by the platform's clock; a refusal MUST never end a transaction: it is failed only when the network says it failed, and its reason MUST be kept for the seller; the same action MUST never happen twice (#48, `OD-T11`).
- **FR-015**: Confirmation MUST read the chain, be safe to repeat, and move the order only through the single transition function (#48, BR-16, `OD-T11`).
- **FR-016**: Confirmation MUST be usable without a person's session, so that F-13 can confirm the same transaction from a webhook or a reconciliation (#48, P-9, `OD-T11`).
- **FR-017**: Signed and unsigned transaction data MUST be cleared when a transaction ends, and never logged (#48, data-model §3).

### Deposit (#49, #50)

- **FR-018**: The escrow configuration MUST come only from the frozen order conditions and the platform addresses, exactly as escrow-integration §3, with nothing personal (#49, BR-07, `OD-T03`, `OD-B13`).
- **FR-019**: Before any approval, the platform MUST check the role rules and that the seller has the trustline, the USDC amount and enough XLM (#49, TW-ENV-6, TW-TX-6).
- **FR-020**: The seller MUST create the escrow and then deposit the order amount, each with their own approval; the deposit MUST be prepared only after the escrow is confirmed (#49, S-4, `OD-T03`).
- **FR-021**: The database MUST keep only the escrow reference (#45, #49, #52, `OD-T19`).
- **FR-022**: After a reload, an expiry or a rejected approval, the seller MUST continue with the same escrow; an order MUST never have two escrows (#49).
- **FR-023**: Nothing MUST be prepared or sent for a deposit from the deposit deadline on; what was sent before it counts when confirmed later (#49, BR-08, `OD-B02`).
- **FR-024**: The order MUST reach `IN_CUSTODY` only when every check of escrow-integration §7 passes on data read from the chain (#50, P-3, BR-01, BR-03).
- **FR-025**: Only the seller's deposits MUST count toward the amount; deposits from others MUST neither count nor block (#50, BR-02).
- **FR-026**: Entering `IN_CUSTODY` MUST start the payment window (#50, BR-08, `OD-B02`).
- **FR-027**: A failed check MUST keep `CREATED` and record the reason; data not up to date yet MUST count as "still confirming", not as failure (#50).
- **FR-028**: Until F-13 and F-06 exist, a sent deposit MUST stay confirmable later by the same function, and a deposit timeout MUST first settle any sent deposit by its hash (handoff to F-06, F-13, `OD-T05`).

### Screens (#51, #52)

- **FR-029**: The seller MUST see three steps (create escrow, deposit, verify), each with preparing, approve in wallet, sending and confirming, and why there are two approvals (#51, CV-16, app-flow §5).
- **FR-030**: Rejection, expiry, missing XLM, missing USDC and missing trustline MUST each have a clear message with the way to fix it (#51).
- **FR-031**: Nothing MUST be shown as done before the server confirms it, and a reload MUST continue at the server's step (#51).
- **FR-032**: The buyer MUST see that the deposit is in progress (#51).
- **FR-033**: The escrow panel MUST show live status, amount, balance, milestone, roles with readable names and deposits, with links to the escrow viewer and the explorer, fetched each time and never stored (#52, `OD-T19`).
- **FR-034**: Only the order's parties, and the arbiter of a disputed order, MUST read the escrow panel (#52).
- **FR-035**: If Trustless Work does not answer, only the panel MUST show an error with a retry (#52, app-flow §5).
- **FR-036**: Each screen MUST have loading, empty and error states, from 360 px, with a keyboard, in light and dark (#51, #52, ui-style-guide).

### Key Entities

- **Escrow**: reference to the order's escrow: contract, network, type, version, deploy transaction. Exists since F-09.
- **Escrow transaction**: one prepared on-chain action, its expected signer, hash, validity and fate. Exists since F-09.
- **Order**: gains no field; enters `IN_CUSTODY` through the existing transition.

## Success Criteria *(mandatory)*

- **SC-001**: On testnet, a seller deposits with two approvals and the order reaches `IN_CUSTODY` only after every check passes.
- **SC-002**: Each check of the deposit, and each kind of refused transaction, has a test that fails without it.
- **SC-003**: A network failure after sending, repeated in a test, never produces a second action or a second escrow.
- **SC-004**: A search of the browser bundles and of every answer finds no API key and no platform secret.
- **SC-005**: A search of the database finds no escrow balance, role, milestone or deposit.
- **SC-006**: Fees on withdrawing remaining funds and fee rounding are measured on testnet and written in the platform reference.
- **SC-007**: No automatic accessibility error, light and dark, desktop and phone.

## Assumptions

- Testnet only, with Testnet USDC (`OD-T08`). Each seller already has XLM from onboarding (`OD-T16`).
- Every approval opens the Cavos approval window (CV-16); that is why a deposit asks twice.
- Webhooks, the money ledger and the scheduler are F-13; this feature confirms by asking the chain while the page is open.

## Out of Scope

Webhooks and reconciliation (F-13), revealing payment details (F-05, #68), release, cancellation and its returns (F-05, F-06),
disputes (F-07), multi-release escrows and mainnet. Platform keys are configured here but sign nothing until F-06.

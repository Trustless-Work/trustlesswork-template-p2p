# Feature Specification: Orders and state machine (F-03)

**Feature Branch**: `007-orders`

**Created**: 2026-12-23

**Status**: Implemented

**Input**: Epic #38 "[Epic F-03] Orders and state machine" and its sub-issues #39–#44: accept an offer, freeze its conditions,
and move the order only through the transitions of the business context.

## Clarifications

### Session 2026-12-23

`OD-B02`, `OD-B06`, `OD-B08`–`OD-B10`, `OD-B12`, `OD-B13` and `OD-T09` are resolved. These gaps had a reasonable default, taken
without asking the owner. They are open to correction in review:

- Q: Who is the actor of a transition that the platform confirms after a person signs? → A: The person who started it. The deposit is of the seller (permission matrix); the platform only verifies it.
- Q: Against which moment is a deadline checked? → A: The moment the person acted. An action submitted in time counts, even if the network confirms it after the deadline. At the exact deadline, time is over.
- Q: Can the seller confirm after the 60 minutes, before the platform opens the dispute? → A: No. BR-12 sends the order to dispute, and a late scheduler never allows a late action (`OD-T05`).
- Q: Can a party open a dispute after a deadline, before the platform acts? → A: Yes. BR-13 has no time limit.
- Q: What makes two requests the same order? → A: A key that the browser creates when the dialog opens. The same key with the same content returns the first order; with other content it is refused.
- Q: What if the platform fee changes while somebody reads the dialog? → A: The order is not created and the dialog says so: nobody is bound to a fee they did not see (BR-07).
- Q: Which orders "need my action"? → A: Those whose next step is mine and still in time: deposit (seller), pay (buyer), confirm (seller). A dispute waits for the arbiter.
- Q: Does the arbiter see orders in the list? → A: No. They read one order by its address, and only if it is or was disputed. The queue is F-07.
- Q: When does the answer contain the payment details? → A: Never in this feature. No order can reach custody yet, and F-05 reveals them (#68, `OD-B09`).
- Q: Which platform wallets are compared with the parties? → A: The arbiter, the only one that exists. F-04 adds the others to the same check, with the trustline of the platform wallet.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Accept an offer (Priority: P1)

A person finds an offer, says how much, reads every condition and creates the order.

**Why this priority**: it turns the market into trades.

**Independent Test**: accept one offer of each kind and compare the order with the offer.

**Acceptance Scenarios**:

1. **Given** an offer, **When** the person writes an amount in USDC or in fiat, **Then** they see the other one, the price, both fees, the estimated net, the time to pay and who does what next.
2. **Given** a sell offer, **When** the person accepts it, **Then** they are the buyer and choose one of its payment methods.
3. **Given** a buy offer, **When** the person accepts it, **Then** they are the seller and choose the account where they are paid.
4. **Given** the dialog, **Then** it says that the fees also apply if the USDC returns to the seller.
5. **Given** an amount outside the limits or above what is left, **Then** the field says so and nothing is sent.
6. **Given** somebody took the last amount meanwhile, **When** the person confirms, **Then** a clear message says so and no order exists.
7. **Given** a confirmed order, **Then** the person arrives at its page.
8. **Given** their own offer, or the arbiter, **Then** there is nothing to accept.

---

### User Story 2 - Follow an order (Priority: P1)

Buyer and seller see the same order, each with their own next step.

**Why this priority**: every later feature acts inside this page.

**Independent Test**: open an order in each state as buyer and as seller.

**Acceptance Scenarios**:

1. **Given** an order, **When** a party opens it, **Then** they see state, time left, conditions, what comes next for them, and the history.
2. **Given** a change on the server, **When** the page is open, **Then** it appears without a reload.
3. **Given** a wrong clock in the device, **Then** the countdown is still right.
4. **Given** any other person, **Then** the order does not exist for them.

---

### User Story 3 - Find my orders (Priority: P2)

A person sees all their orders, first the ones waiting for them.

**Independent Test**: with orders in several states and both roles, use each filter.

**Acceptance Scenarios**:

1. **Given** orders, **Then** *Needs my action* comes first, and no order appears twice.
2. **Given** filters of state and role, **When** they change, **Then** the lists and the address of the page change.
3. **Given** more orders than a page, **When** the person asks for more, **Then** they are added without repeating any.

### Edge Cases

- Two people take the last amount at the same time: one gets it.
- The answer is lost and the person confirms again: there is one order.
- Two actions on the same order at the same time: one wins and the other is told that the order changed.
- The confirmation of the same escrow transaction arrives twice: the second changes nothing.
- The history cannot be written: the state does not change.
- The buyer of a buy offer removed their USDC trustline: the order is not created.
- The account was archived or belongs to somebody else: the order is not created.
- The offer or the account changes later: the order keeps its conditions.

## Requirements *(mandatory)*

- **FR-001**: States and transitions MUST be exactly those of business-context §5, in one module without I/O (#39, Constitution VI).
- **FR-002**: Each transition MUST only accept the actors of the permission matrix, and a buyer or seller MUST be the one of that order; the arbiter MUST be neither (#39, domain-model §4, `OD-B06`).
- **FR-003**: Deposit, payment notice and confirmation MUST be refused from their deadline on, and timeouts before it (#39, BR-08, BR-09, BR-12).
- **FR-004**: A cancellation by the buyer MUST have their declaration (#39, BR-10).
- **FR-005**: While a cancellation is settling, only that cancellation MUST be accepted (#39, escrow-integration §5).
- **FR-006**: State, version, deadlines, returned liquidity and one history entry MUST change together or not at all (#40, BR-16).
- **FR-007**: Of two simultaneous transitions one MUST win and the other MUST get a conflict (#40).
- **FR-008**: The same escrow transaction MUST move an order once (#40).
- **FR-009**: A transition with an on-chain step MUST name a confirmed escrow transaction of that order and action (#40, BR-01, Constitution VII).
- **FR-010**: No other code MUST write an order state or its history, checked automatically (#40).
- **FR-011**: A cancelled order MUST return its amount to the offer (#40, `OD-B08`).
- **FR-012**: The deposit window MUST be 15 minutes, the payment window that of the offer, and the confirmation window 60 minutes (#40, #41, `OD-B02`).
- **FR-013**: The buyer MUST be who receives the asset and the seller who delivers it, whoever published (#41, `OD-B10`).
- **FR-014**: The order MUST freeze addresses, asset, amounts, price, method, encrypted payment details, both fees, estimated net and window (#41, BR-07, `OD-B13`).
- **FR-015**: Simultaneous orders MUST never take more than the offer has (#41, `OD-B08`).
- **FR-016**: Repeating a request MUST NOT create a second order (#41).
- **FR-017**: An order MUST NOT be created if the taker is the author or the arbiter, a party is a platform wallet, or the buyer has no trustline for the asset (#41, escrow-integration §2).
- **FR-018**: The dialog MUST show every frozen condition before confirming, and that fees also apply to a return (#42, BR-07, `OD-B12`).
- **FR-019**: If the platform fee is not the one shown, the order MUST NOT be created (#42, BR-07).
- **FR-020**: Only the parties MUST read an order, and the arbiter once it is or was disputed. Anyone else MUST get the answer of an order that does not exist (#43).
- **FR-021**: The server MUST say which actions this user can take, the deadlines and its own time (#43, #44).
- **FR-022**: No answer MUST contain payment details (#43, `OD-B09`).
- **FR-023**: The list MUST put what needs the user's action first, with filters of state and role, in pages (#43).
- **FR-024**: The order page MUST show state, countdown, conditions, next step and history, and keep places for payment, chat and escrow (#44, app-flow §5).
- **FR-025**: The status MUST use the chip of the style guide (#44, `OD-T09`).
- **FR-026**: Each screen MUST have loading, empty and error states, from 360 px, with a keyboard, in light and dark (#42–#44).

### Key Entities

- **Order**: frozen conditions, state, version, deadlines. Exists since F-09; gains the key of its request.
- **Order transition**: one history entry. Exists since F-09.

## Success Criteria *(mandatory)*

- **SC-001**: Two users create one order from each kind of offer and both see it.
- **SC-002**: Every pair of states and every wrong actor outside the tables is refused in a test.
- **SC-003**: With many simultaneous orders, the sum never passes the total of the offer.
- **SC-004**: A search for account details finds nothing in the answers of the orders API.
- **SC-005**: No automatic accessibility error, light and dark, desktop and phone.

## Out of Scope

Escrow operations (F-04), payment and chat (F-05), cancellation and the scheduler that enforces time limits (F-06), disputes
(F-07). They call this state machine. Until F-06, an order without a deposit stays in `CREATED` and keeps its amount.

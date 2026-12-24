# Feature Specification: Offers (F-02)

**Feature Branch**: `006-offers`

**Created**: 2026-12-23

**Status**: Implemented

**Input**: Epic #32 "[Epic F-02] Offers" and its sub-issues #33–#37: "Let users publish, find and withdraw offers to buy and
sell USDC."

## Clarifications

### Session 2026-12-23

`OD-B02` (windows), `OD-B08` (offer model), `OD-B09` (privacy) and `OD-B10` (both directions) are resolved. These gaps had a
reasonable default, taken without asking the owner. They are open to correction in review:

- Q: Accepting an offer creates an order, which is F-03. What does the market show until then? → A: Everything except the accept action, and one sentence that says it is not built yet. The rule that decides who can take an offer, and the reservation of liquidity, are built and tested here; F-03 calls them.
- Q: Is the amount filter in USDC or in fiat? → A: USDC, like the limits of the offer. It works without choosing a currency.
- Q: In which order does the market list? → A: Newest first. Prices of different currencies cannot be compared.
- Q: What does another person see of the author? → A: The display name, if any, and always the short address, so nobody can pass for another person with a name.
- Q: What happens when less than the minimum is left? → A: The offer takes no more orders (domain-model §2). It leaves the market, and its author sees it as "Sold out". An order that is cancelled gives its amount back and the offer returns.
- Q: Can the last order be smaller than the minimum? → A: No.
- Q: Can an order be worth nothing in fiat? → A: No. The minimum amount must be worth at least 0.01.
- Q: How many accounts can a sell offer have? → A: One per payment method.
- Q: Which fees does the example use? → A: The platform fee of this environment (`OD-B13`) and the protocol fee of 0.3 % (TW-FEE-1), on an order of the maximum amount. Each order freezes its own (BR-07).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Publish an offer (Priority: P1)

A person says what they want to buy or sell, at what price and with which limits.

**Why this priority**: without offers there is no market and no order.

**Independent Test**: publish one offer of each kind and read them in the database.

**Acceptance Scenarios**:

1. **Given** the form, **When** the person chooses to buy or sell, a currency, a price, the limits, the total, the methods and the window, **Then** a live summary shows the limits and the total in fiat, and an example of fees and net.
2. **Given** a seller without an account in that currency, **When** the form opens, **Then** it asks for the account first and links to the profile.
3. **Given** a method with several accounts, **When** the seller chooses it, **Then** they choose which account.
4. **Given** a buyer, **When** they choose methods, **Then** no account is asked.
5. **Given** a value that breaks a rule, **When** they publish, **Then** the field says what is wrong and nothing is stored.
6. **Given** a seller with less USDC than the total, **When** they fill the form, **Then** it warns and still lets them publish.
7. **Given** any offer, **When** the form shows, **Then** it says that publishing does not move funds.

---

### User Story 2 - Find an offer (Priority: P1)

A person looks for somebody to trade with.

**Why this priority**: it is the home page of the app.

**Independent Test**: with two users and one offer of each kind, find each one with every filter.

**Acceptance Scenarios**:

1. **Given** the **Buy** tab, **Then** it lists sell offers; the **Sell** tab lists buy offers.
2. **Given** filters of currency, method and amount, **When** they change, **Then** the list and the address of the page change, and opening that address again shows the same.
3. **Given** more offers than a page, **When** the person asks for more, **Then** they are added without repeating any.
4. **Given** their own offer, **Then** it is marked as theirs and cannot be accepted.
5. **Given** a withdrawn or sold out offer, **Then** it is not listed.
6. **Given** any offer, **Then** it shows the payment methods, never the account.

---

### User Story 3 - Follow and withdraw my offers (Priority: P2)

An author sees how their offers go and withdraws the ones they do not want.

**Why this priority**: people need a way out, but only after publishing.

**Independent Test**: publish, withdraw, and look for the offer in both lists.

**Acceptance Scenarios**:

1. **Given** offers, **When** the page opens, **Then** each shows its status, the available and total amount, and its orders.
2. **Given** an active offer, **When** the author withdraws it, **Then** the page first explains that existing orders continue, and asks.
3. **Given** a withdrawn offer, **Then** it leaves the market, stays in the list and cannot come back.
4. **Given** an offer of somebody else, **When** a person tries to withdraw it, **Then** it is refused and nothing changes.

### Edge Cases

- Two orders at the same time for the last amount: one gets it.
- An account is archived while an offer that uses it is being published: one of the two is refused.
- An offer is withdrawn twice, or in two tabs: the second time says that it was already withdrawn.
- Filters in the address that do not exist are ignored.
- The connection fails while publishing: the form keeps what was typed.
- The arbiter opens the publish page: it says that the arbiter cannot trade.

## Requirements *(mandatory)*

- **FR-001**: Offers MUST have price > 0 with at most 6 decimals, amounts with at most 7, and 0 < minimum ≤ maximum ≤ total (#33, `OD-B08`).
- **FR-002**: The payment window MUST be 15, 30 or 60 minutes (#33, `OD-B02`, BR-08).
- **FR-003**: Methods MUST belong to the catalog and to the currency, at least one and without repeating (#33, `OD-B08`).
- **FR-004**: A sell offer MUST have one payment account per method; a buy offer MUST have none (#33, `OD-B10`).
- **FR-005**: The minimum order MUST be worth at least 0.01 in fiat, and the total MUST be an amount the system can store (#33).
- **FR-006**: An offer MUST take an order only when it is active, the amount is within its limits and its available liquidity, and the person is neither its author nor the arbiter (#33, §2, `OD-B06`).
- **FR-007**: Withdrawn MUST be final, and MUST NOT change existing orders (#33, BR-07).
- **FR-008**: Liquidity MUST never be oversold, even with simultaneous orders (epic #32).
- **FR-009**: The author MUST come from the session, and each account of a sell offer MUST be theirs, active, and of that method and currency (#34).
- **FR-010**: An account MUST NOT end archived in an active offer, even at the same moment (#34, data-model §4).
- **FR-011**: The market MUST list only offers that can take an order, by direction, currency, method and amount, in pages (#34, #36).
- **FR-012**: No answer MUST contain payment details, labels or accounts (#34, `OD-B09`).
- **FR-013**: Only the author MUST be able to withdraw. There is no edit (#34).
- **FR-014**: The arbiter MUST NOT publish offers (`OD-B06`, identity-and-wallet §6).
- **FR-015**: The form and the server MUST apply the same rules (#35).
- **FR-016**: The form MUST show fiat totals, an example of both fees and the net, that publishing moves no funds, and a warning that does not block when the balance is lower than the total (#35, `OD-B12`).
- **FR-017**: The market MUST have the tabs Buy and Sell, keep filters in the address, and mark own offers (#36).
- **FR-018**: My offers MUST show status, available and total amount and number of orders, and withdraw after a confirmation (#37).
- **FR-019**: Each screen MUST have loading, empty and error states, from 360 px, with a keyboard, in light and dark (#35–#37).

### Key Entities

- **Offer**: author, direction, asset, currency, price, limits, total and available amount, window, status. Exists since F-09.
- **Offer payment method**: method and, in a sell offer, the account. Exists since F-09.

## Success Criteria *(mandatory)*

- **SC-001**: Two users publish one offer of each kind and find them with filters.
- **SC-002**: With many simultaneous reservations, the sum never passes the total.
- **SC-003**: A search for account details, labels and ids finds nothing in the answers of the offers API.
- **SC-004**: No automatic accessibility error, light and dark, desktop and phone.

## Out of Scope

Price feeds, floating prices, editing offers, ratings (epic #32). Accepting an offer (F-03).

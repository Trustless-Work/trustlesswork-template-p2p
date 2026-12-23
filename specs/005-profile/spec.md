# Feature Specification: Profile and payment accounts (F-11)

**Feature Branch**: `005-profile`

**Created**: 2026-12-23

**Status**: Implemented

**Input**: Epic #28 "[Epic F-11] Profile and payment accounts" and its sub-issues #29–#31: "Let users manage their basic data
and where they receive fiat."

## Clarifications

### Session 2026-12-23

`OD-B08` (closed catalog) and `OD-B15` (scope) are resolved. These gaps had a reasonable default, taken without asking the
owner. They are open to correction in review:

- Q: Which currencies and methods ship first? → A: EUR, USD, BRL and CRC, with SEPA transfer, US bank transfer (ACH), Pix, SINPE Móvil and Wise. Confirmed by the owner, who added CRC and SINPE Móvil. They show the cases a fork meets: one currency or several, and different fields. A fork changes one file.
- Q: Can the owner read their own full details again? → A: Yes, only when editing that account. The list shows a masked value.
- Q: Can an account change its method or currency? → A: No. An offer points to the account for that method. The person archives it and adds another.
- Q: Can an archived account come back? → A: No. It can be added again.
- Q: Who sees the display name? → A: For now, only its owner. F-02 and F-03 will show it to the other party, so it cannot hide characters that imitate another name.
- Q: Are the details checked with the bank? → A: No. Only their format and, where the format has one, the control number.
- Q: Does a wallet that is not ready reach the profile? → A: No, as any section (F-01).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Say where I am paid (Priority: P1)

A seller saves one or more accounts where buyers will send the money.

**Why this priority**: a sell offer needs one (app-flow §4). F-02 cannot start without it.

**Independent Test**: add an account of each method, reload, edit one, archive another, and read the database.

**Acceptance Scenarios**:

1. **Given** no accounts, **When** the profile opens, **Then** it says so and offers to add one.
2. **Given** a currency, **When** the person chooses a method, **Then** only the methods of that currency are offered, each with its own fields.
3. **Given** an invalid field, **When** they save, **Then** the field says what is wrong and nothing is stored.
4. **Given** a saved account, **When** the list opens, **Then** it shows the label, the method, the currency and a masked value.
5. **Given** a saved account, **When** the person edits it, **Then** they see their details and can change them; existing orders keep the ones they had (BR-07).
6. **Given** an account that no active offer uses, **When** they archive it and confirm, **Then** it leaves the list and stays in the database.
7. **Given** an account used by an active offer, **When** they archive it, **Then** it is refused and says why.

---

### User Story 2 - Nobody else reads my details (Priority: P1)

Bank details are private: only their owner reads them, and a copy of the database does not reveal them.

**Why this priority**: it is the most sensitive data of the product.

**Independent Test**: with two users, try each endpoint on the other's account; search the details in the database, the audit log and the server logs.

**Acceptance Scenarios**:

1. **Given** another user's account, **When** someone reads, edits or archives it, **Then** the answer is the same as for one that does not exist.
2. **Given** a saved account, **When** the database is read, **Then** no detail is readable.
3. **Given** any request about accounts, **When** it is logged or audited, **Then** the entry has no details and no label.

---

### User Story 3 - See and edit my basic data (Priority: P2)

A person sees their name, wallet and balances in one page, protects the wallet, and signs out.

**Why this priority**: useful, but trading does not depend on it.

**Independent Test**: change and remove the name; compare the balances with the explorer; block the Stellar network and reload.

**Acceptance Scenarios**:

1. **Given** no name, **When** the page opens, **Then** it shows the short address instead.
2. **Given** a name of 2 to 40 characters, **When** it is saved, **Then** it stays after a reload. An empty one removes it.
3. **Given** the wallet, **When** the page opens, **Then** it shows the full address, with copy and explorer link, XLM, USDC and whether USDC is enabled.
4. **Given** the Stellar network does not answer, **When** the page opens, **Then** only the balances show an error, with a retry.
5. **Given** a wallet without a passkey, **When** the browser supports it, **Then** the person can add one.
6. **Given** the profile, **When** they sign out, **Then** it works as in the account menu.

### Edge Cases

- The wallet is not connected in this browser: everything works except the passkey, which needs it.
- The person archives an account twice, or in two tabs: the second time it does not exist, and the list updates.
- Details pasted with spaces or hyphens are accepted and cleaned.
- The connection fails while saving: the form keeps what was typed.

## Requirements *(mandatory)*

- **FR-001**: The system MUST have one closed catalog of fiat currencies and payment methods, with the currencies of each method, its fields and their validation (#29, `OD-B08`).
- **FR-002**: Unknown codes, a method that does not apply to the currency, missing, invalid or unknown fields MUST be rejected (#29).
- **FR-003**: Adding a method MUST change one file, and the guide MUST say how (#29).
- **FR-004**: The owner MUST be able to list, create, edit and archive accounts. Nothing is deleted (#30).
- **FR-005**: Details MUST be encrypted before they are stored and bound to their owner (#30).
- **FR-006**: The list MUST show the label and a masked value. Full details MUST be returned only to their owner, one account at a time (#30).
- **FR-007**: Another user's account MUST answer as one that does not exist (#30).
- **FR-008**: An account used by an active offer MUST NOT be archived (#30).
- **FR-009**: Editing an account MUST NOT change existing orders (#30, BR-07).
- **FR-010**: Logs and audit entries MUST name the person, the action and the account, never details or labels (#30).
- **FR-011**: The display name MUST have 2 to 40 characters, be optional, and reject invisible characters; the short address replaces it (#31).
- **FR-012**: The profile MUST show the address with copy and explorer link, and XLM, USDC and trustline read from the network (#31).
- **FR-013**: A network failure MUST affect only the balances (#31).
- **FR-014**: The profile MUST show whether there is a passkey, let the person add it, and let them sign out (#31).
- **FR-015**: Each block MUST have its loading, empty and error states, from 360 px, with a keyboard, in light and dark (#31).

### Key Entities

- **Payment account**: owner, method, currency, label, encrypted details, archive date. Exists since F-09.
- **Payment method**: code, name, currencies, fields. In the code, not in the database.

## Success Criteria *(mandatory)*

- **SC-001**: A person adds their first account in under one minute.
- **SC-002**: With two users, every endpoint refuses the other's account.
- **SC-003**: A search for the saved details finds nothing in the database, the audit log or the server logs.
- **SC-004**: No automatic accessibility error, light and dark, desktop and phone.

## Out of Scope

KYC, reputation, avatars, public profiles, notification settings (epic #28). Checking an account with the bank.

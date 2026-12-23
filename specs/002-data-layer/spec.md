# Feature Specification: Data Layer and Traceability (F-09)

**Feature Branch**: `002-data-layer`

**Created**: 2026-12-23

**Status**: Implemented (#15 added after #9–#14)

**Input**: Epic #8 "[Epic F-09] Data layer and traceability" and its sub-issues #9–#15: "Create the database and the tools that make every action and every movement of money traceable."

## Clarifications

### Session 2026-12-23

No open `OD-*` affects this feature (`OD-T02`, `OD-T19`, `OD-T20`, `OD-T21` are resolved). These gaps had a
reasonable default, taken without asking the owner. They are open to correction in review:

- Q: How are actors written in the database, given that the vocabulary uses `buyer` and the documented model `BUYER`? → A: Both stay as documented. One tested mapping translates between them.
- Q: Does the app start without an encryption key? → A: No. A missing or invalid key stops the app and names the variable, like any other required setting. The sample file stays without a key, because a published key protects nothing.
- Q: What happens when an action succeeds but its audit entry cannot be written? → A: The caller receives the real result and the failure is logged as an error with the same request id. Reporting a failure would invite a repeat of an action that already happened.
- Q: May a caller choose the request id? → A: No. The server always creates it, so nobody can forge or reuse one.
- Q: Does "cannot be changed" include emptying a whole table? → A: Yes.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A working database on a clean machine (Priority: P1)

A developer who clones the template starts the local services and creates the database with two commands, and gets the complete documented model.

**Why this priority**: every later feature stores something. Nothing else in the build order can start without it.

**Independent Test**: on a machine with no previous data, run the two documented commands and list what was created.

**Acceptance Scenarios**:

1. **Given** a clean machine, **When** the developer starts the services, **Then** database and file storage report healthy and accept connections from that computer only.
2. **Given** an empty database, **When** the migrations run, **Then** the 17 documented entities exist and the model and the database show no difference.
3. **Given** stored data, **When** the services restart, **Then** the data is still there.
4. **Given** a clean clone, **When** the project is installed and built, **Then** it succeeds with no manual step in between.
5. **Given** a missing or invalid database address, **When** the app starts or builds, **Then** it stops and names the setting.

---

### User Story 2 - History and money records that nobody can alter (Priority: P1)

An arbiter, auditor or operator can trust the order history, the money movements, the evidence and the audit log, because the database itself rejects any change, even if the application has a bug.

**Why this priority**: disputes are decided with these records (BR-15, BR-16). A record that can be edited proves nothing.

**Independent Test**: attempt each forbidden operation directly on the database and confirm that it is rejected.

**Acceptance Scenarios**:

1. **Given** a recorded transition, money movement, evidence item or audit entry, **When** anything tries to edit, delete or empty it, **Then** the database rejects it.
2. **Given** an existing order, **When** anything tries to change one of its conditions, **Then** the database rejects it (BR-07), while its state and deadlines can still change.
3. **Given** an order, **When** a transition by a person is stored without that person, or a platform transition with one, **Then** the database rejects it (BR-16).
4. **Given** an offer, **When** its available amount would fall below zero or exceed its total, **Then** the database rejects it.
5. **Given** an order with a submitted escrow transaction, **When** a second one is submitted, **Then** the database rejects it.
6. **Given** a file without its fingerprint, or an order whose buyer and seller are the same, **When** it is stored, **Then** the database rejects it.

---

### User Story 3 - Every request can be reconstructed (Priority: P2)

An operator who receives an error report with a request id finds the matching logs, the audit entry and the affected records.

**Why this priority**: it needs the database, and it must exist before the first feature that changes data (F-01).

**Independent Test**: send an action that is rejected and follow its request id from the response to the logs and the audit log.

**Acceptance Scenarios**:

1. **Given** any request to the server's interface, **When** it is answered, **Then** the response carries a request id and the logs hold its start, end and duration with that id.
2. **Given** an action that is rejected, **When** it finishes, **Then** one audit entry says `REJECTED`, with its error code and the same request id.
3. **Given** an unexpected internal failure, **When** the caller receives the error, **Then** it has a stable code, a safe message and the request id, and nothing about the internal cause.
4. **Given** sensitive values in what is logged or audited, **When** it is stored, **Then** those values do not appear.

---

### User Story 4 - Personal data unreadable at rest (Priority: P2)

A seller's bank details and the notes of a dispute cannot be read by someone who obtains a copy of the database.

**Why this priority**: it is needed by the first feature that stores bank details (F-11), not before.

**Independent Test**: protect a text, inspect the stored value, and recover it only with the right key and owner.

**Acceptance Scenarios**:

1. **Given** a protected text, **When** it is read with the same key and context, **Then** the original returns.
2. **Given** a protected text, **When** it was altered, or is read with another key, or was copied to another owner or field, **Then** reading fails.
3. **Given** the same text protected twice, **When** both results are compared, **Then** they differ.
4. **Given** a key of the wrong size, **When** the app starts or builds, **Then** it stops and names the setting without showing its value.

### User Story 5 - Exact amounts and fees (Priority: P2)

A buyer and a seller see, before accepting, the same amounts and fees that the escrow will apply later.

**Why this priority**: no screen shows amounts yet; offers (F-02) and orders (F-03) need it.

**Independent Test**: calculate known orders and compare every digit.

**Acceptance Scenarios**:

1. **Given** an order of 100 USDC with fees of 0.3 % and 1 %, **When** it is calculated, **Then** the fees are 0.30 and 1.00 and the net is 98.70 (BR-02).
2. **Given** any valid order, **When** it is calculated, **Then** net plus both fees equals the amount, to the smallest unit.
3. **Given** an amount and a price, **When** the payment is calculated, **Then** it has two decimals, and an exact half goes up.
4. **Given** a text that is not a plain amount or has too many decimals, **When** it is read, **Then** it is refused, never rounded in silence.

### Edge Cases

- An order so small that a fee is under the smallest unit: that fee is zero.
- A result too large to be stored: it is refused.

- The tests run while a developer has data: they use their own database and never touch the development one.
- The configured database is not on the developer's machine: the tests refuse to run.
- The audit entry cannot be written: see Clarifications.
- Metadata holds nested, circular or very deep values: it is stored cut short, never failing the request.
- The development server reloads code: connections do not pile up.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Local database and file storage MUST start with one command, report their health, keep data between restarts, listen only on the developer's computer and match the sample configuration (#9).
- **FR-002**: The system MUST have one server-only access point to the database, unusable from browser code, that survives code reloads (#10, `OD-T02`).
- **FR-003**: Installing the project MUST leave it ready to build, locally and in continuous integration, with commands to create, apply and browse the database (#10).
- **FR-004**: The database MUST implement the entities, relations, indexes and limits of `docs/engineering/data-model.md` §5–§6 and show no difference from the declared model (#11).
- **FR-005**: The database MUST NOT hold escrow balances, roles, milestones or flags, nor the escrow copy inside a webhook (`OD-T19`, `OD-T20`).
- **FR-006**: The database MUST reject editing, deleting or emptying order history, money movements, evidence and audit log (`OD-T21`, BR-16).
- **FR-007**: The database MUST reject changing the conditions of an order (BR-07).
- **FR-008**: The database MUST reject invalid amounts, negative liquidity, trading with oneself, transitions without the right actor, malformed evidence and two in-flight escrow transactions for one order.
- **FR-009**: Automated tests MUST attempt every operation of FR-006 to FR-008 on a real database, isolated from development data, locally and in continuous integration, and fail if a protection is removed (#12).
- **FR-010**: Every request handled through the common wrapper MUST get a server-made request id, returned to the caller and present in its logs, with start, end and duration (#13).
- **FR-011**: Every changing request MUST leave one audit entry with actor, action, entity, outcome and error code, also when it is rejected or fails (#13).
- **FR-012**: Errors MUST be returned as a stable code, message and request id, never an internal or upstream error (#13).
- **FR-013**: Secrets, cookies, transaction envelopes, payment details, chat and evidence MUST NOT reach logs or audit metadata (#13).
- **FR-014**: The system MUST protect personal text at rest so that it is confidential, tamper-evident, different each time and bound to its owner and field, with a version mark that allows a later change of method (#14).
- **FR-015**: The database address and the encryption key MUST be validated when the app builds and starts; the key MUST be exactly 32 bytes (#10, #14).
- **FR-016**: This feature MUST NOT add business operations, public endpoints or screens. Each feature adds its own.
- **FR-017**: The system MUST calculate payment amounts, both fees and the estimated net without approximate arithmetic, rounding each fee down as the escrow does and giving the remainder to the receiver (#15, BR-02, `OD-B12`).
- **FR-018**: The system MUST read and show asset amounts with at most 7 decimals and refuse any other text (#15).

### Key Entities

Defined in `docs/engineering/data-model.md` and `docs/product/domain-model.md`. The 17 entities: user, sign-in
challenge, session, payment account, offer, offer payment method, order, order transition, escrow reference, escrow
transaction, webhook event, money movement, chat message, cancellation declaration, dispute, evidence, audit log.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A developer with the prerequisites goes from clone to a complete database with two commands after creating the environment file.
- **SC-002**: 100 % of the forbidden operations in User Story 2 are rejected, and removing any single protection makes at least one test fail.
- **SC-003**: From one request id, an operator finds the logs, the audit entry and the records of that request.
- **SC-004**: No sensitive value planted in a test appears in the logs, the audit log or an error response.
- **SC-005**: 100 % of altered, moved or wrongly keyed protected values are refused.
- **SC-006**: The fast test suite still finishes in under 10 seconds and needs no database.
- **SC-007**: In every tested order, net plus fees equals the amount exactly.

## Assumptions

- Business logic, queries per feature, retention and key rotation are out of scope.
- BR-07 and BR-16 are implemented here only as storage guarantees; their flows belong to F-03.
- One environment has one database and one Stellar network (`data-model.md` §4).
- The database account of the app owns its tables. The protections stop bugs and misuse of the app, not an administrator who removes them on purpose.

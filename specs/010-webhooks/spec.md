# Feature Specification: Webhooks and reconciliation (F-13)

**Feature Branch**: `010-webhooks`

**Created**: 2026-12-24

**Status**: Draft

**Input**: Epic #53 "[Epic F-13] Webhooks and reconciliation" and its sub-issues #54–#60: confirm every escrow event quickly
and never lose one, even if webhooks fail.

## Clarifications

### Session 2026-12-24

Two business questions are open and belong to the owner (listed in `research.md` §9 with options). Nothing in this spec
depends on the answers already waiting for the owner (whole platform fee percents only; who pays the fees when an excess is
returned, G-11): the money record writes what the chain did, whatever the answer. The other gaps had a reasonable default,
taken without asking. They are open to correction in review:

- Q: May an event move an order? → A: No. An event is only a signal that something may have happened on an escrow. The order
  moves only after the platform reads the chain itself, through the same confirmation that the page uses (`OD-T11`, `OD-T20`).
  Webhook, scheduler and page are three ways to reach one confirmation; none of them writes the order on its own.
- Q: What if the platform stops between answering Trustless Work and processing the event? → A: The event was stored before
  the answer, so the scheduler finds it and processes it. An answer of success always means "stored", never "processed".
- Q: What does a forged, altered, old or oversized delivery do? → A: Nothing: it is refused without being stored and without
  saying why.
- Q: Someone acts on the escrow directly from their wallet, outside the app (G-14). Accepted? → A: Only when the same action,
  by the same person, at that moment, would have been allowed in the app, and the platform knows how to verify that kind of
  action. Then it is confirmed as if the app had sent it. Anything else raises an integrity alert. The order is also put on
  hold only when the effect moved money, changed a role or the escrow's configuration, or came from the platform's own
  keys. This scope is recommended and pending the owner (`research.md` §9).
- Q: Why not hold on every alert, as #59 reads literally? → A: Then a buyer could freeze the seller's money with one direct
  status change out of time: the hold would stop the timeout that returns the seller's funds. An effect that moves no money
  and changes no role raises the alert only, and the order keeps its rules and time limits.
- Q: What does "on hold" mean, given that the state table is closed (business-context §5)? → A: The order keeps its state.
  Nobody can start a new action on it, and the platform moves it no further, until an operator reviews it. The hold is a
  mark on the order, never a new state. Whether the time limits keep running during a hold is an owner decision
  (`research.md` §9, D-1); until decided, no automatic action runs on a held order.
- Q: Can a stranger cause an alert or a hold? → A: Never. Anyone can send tokens to an escrow or extend its life, but those
  are ignored or counted as excess. Only tokens of the order's asset count as money; any other token is ignored everywhere.
  Every action that changes an escrow needs a role's signature.
- Q: An authentic event of a type or shape the platform does not know? → A: Answered with success and stored as ignored,
  with the reason. Only a body that is not usable at all is refused. Refusing an authentic event would make Trustless Work
  retry it and could disable the endpoint.
- Q: Which on-chain effects can this feature verify today? → A: The deposit (F-04) and a party opening a dispute (needed to
  prove that a direct, allowed action is accepted, #59). Marking paid and release (F-05), cancellation returns and excess
  returns (F-06), and arbiter decisions (F-07) are added by those features. Until then, any such effect that the app did not
  send raises the alert: never a silent acceptance.
- Q: Third parties deposit into the escrow. Alert? → A: No. They neither count nor block (escrow-integration §7). They are
  recorded as deposits, so the money still adds up, and returned later as excess (F-05, F-06).
- Q: Which money is recorded? → A: Every deposit, payout to the buyer, return to the seller, excess return and fee that the
  chain shows for the escrow of an order, each once, linked to its transaction.
- Q: Real webhook delivery cannot reach a developer's machine. → A: Automatic tests use requests signed locally with the
  same rules. Delivery from Trustless Work through a tunnel is a separate manual check, reported as not verified until run.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Orders confirm quickly from webhooks (Priority: P1)

When something happens on an order's escrow, Trustless Work tells the platform within seconds, and the order shows the
confirmed result without anybody keeping the page open.

**Why this priority**: today an order moves only while its page asks the chain; a seller who closes the tab leaves a deposit
unconfirmed.

**Independent Test**: with a tunnel, a seller deposits on testnet and closes the tab right after approving; the order reaches
`IN_CUSTODY` from the webhook alone.

**Acceptance Scenarios**:

1. **Given** a deposit confirmed on-chain, **When** its event arrives, **Then** the order reaches `IN_CUSTODY` after the
   platform's own chain read, with one history entry.
2. **Given** the event and the page confirm at the same moment, **Then** the order moves once, with one history entry.
3. **Given** any event, **Then** Trustless Work receives success well before its 15-second limit.

---

### User Story 2 - Nothing is lost when webhooks fail (Priority: P1)

If webhooks never arrive, or the platform stops while handling one, a periodic job reaches the same result a little later.

**Why this priority**: custody correctness cannot depend on a delivery the platform does not control (TW-WH-7).

**Independent Test**: with webhooks off, a deposit sent and left unconfirmed is confirmed by the next scheduler runs.

**Acceptance Scenarios**:

1. **Given** a sent transaction that nobody confirmed, **When** the scheduler runs, **Then** it is confirmed or found failed
   by the network, as the page would.
2. **Given** an event stored but not processed, **When** the scheduler runs, **Then** it is processed.
3. **Given** an escrow event that never arrived as a webhook, **When** the scheduler reconciles that order, **Then** the effect
   is confirmed the same way.
4. **Given** two scheduler runs at the same time, **Then** no effect happens twice.
5. **Given** a call to the scheduler without the right secret, **Then** it is refused.

---

### User Story 3 - Forged or repeated deliveries cause no harm (Priority: P1)

Only authentic events are accepted, each counts once, and their order of arrival does not matter.

**Why this priority**: the receiver is a public door into the custody flow (Constitution VII).

**Independent Test**: send the same signed event twice, an altered one, an old one and one with a wrong secret.

**Acceptance Scenarios**:

1. **Given** an invalid signature, an altered body, a timestamp more than 5 minutes off, or an oversized body, **Then** the
   delivery is refused and nothing is stored.
2. **Given** a valid event sent twice, **Then** one row and one effect.
3. **Given** events out of order, **Then** the final order state is the same as in order.
4. **Given** a secret being rotated, **Then** deliveries signed with either secret are accepted.
5. **Given** an unknown event type or an escrow that is not an order's, **Then** it is stored as ignored and answered with
   success.

---

### User Story 4 - A receipt of every movement of funds (Priority: P2)

Each confirmed deposit, payout, return, excess return and fee is recorded once, linked to its transaction.

**Why this priority**: support and audits need to prove where each unit went (BR-02, data-model §3).

**Independent Test**: settle an order on testnet and compare its records with the explorer.

**Acceptance Scenarios**:

1. **Given** a settled order, **Then** its deposits equal the sum of all its other movements.
2. **Given** any record, **Then** it opens the right transaction in the explorer.
3. **Given** the same transaction processed again, **Then** nothing is added.

---

### User Story 5 - Unexpected on-chain actions are caught (Priority: P2)

When someone acts on an escrow outside the app, the platform accepts it only if the app would have allowed it, and otherwise
raises an alert. It stops the order only when money or control of the escrow moved; nobody without a role can trigger
either.

**Why this priority**: a party can sign directly on Stellar (G-14); a wrong state would mislead the other party.

**Independent Test**: simulate a direct dispute by the buyer (accepted) and a release before the payment notice (alert).

**Acceptance Scenarios**:

1. **Given** a party opens a dispute directly from an allowed state, **Then** the order reaches `IN_DISPUTE` as if the app
   had sent it.
2. **Given** a release before the payment notice, **Then** an integrity alert is recorded, the order keeps its state and is on
   hold, and no new action can start on it.
3. **Given** the escrow's properties or milestones change, **Then** an alert and a hold, and nothing else changes.
4. **Given** the buyer changes the milestone status after the payment deadline, **Then** an alert, no hold, and the order
   keeps its time limits.
5. **Given** a stranger sends any token or extends the escrow's life, **Then** no alert and no hold.
6. **Given** an alert, **Then** the operator has written steps to follow.

---

### User Story 6 - Any developer can test webhooks in minutes (Priority: P3)

A developer without a tunnel sends signed test events to the local app; with a tunnel, a real testnet event arrives.

**Independent Test**: on a fresh clone, follow the guide.

**Acceptance Scenarios**:

1. **Given** no tunnel, **When** the developer runs the test command, **Then** a signed event reaches the local receiver, with
   options for a duplicate, a bad signature and an old timestamp.
2. **Given** a tunnel and the Backoffice steps, **Then** a real testnet event arrives.
3. **Given** a secret rotation or an outage, **Then** the guide says what to do.

### Edge Cases

- `funded` and `deposited` arrive for the same contract funding: only one confirmation is attempted (TW-WH-9).
- The event's copy of the escrow is old or missing: it is never used; the platform reads the current state (TW-WH-10).
- Trustless Work or the chain is down while processing: the event stays ready for retry, with a short reason.
- An event keeps failing: after a bounded number of attempts it stops being retried by itself and is reported; reconciliation
  of its order still covers it.
- The data source lags behind the chain: "not yet", never a failure and never an alert.
- An event arrives for an order the platform has already settled: no state change; money not yet recorded is recorded.
- The endpoint was disabled after days of failures and missed events are not replayed: reconciliation covers them.
- A direct action is allowed in principle but arrives after its time limit: alert, not acceptance.
- The platform's own keys act outside the app: alert (possible key leak).
- An effect seen on the chain needs a verifier that a later feature adds: alert until it exists.
- A held order receives more events: they are recorded; the order does not move.
- A stranger sends a worthless token, many dust deposits, or extends the escrow's life: no money row for the foreign token,
  no alert, no hold. The extra webhooks cost at most one reconciliation per order every few seconds.
- Trustless Work rate-limits the scheduler: the run stops calling it and waits as told; people keep their share of the
  limit.
- The chain-history service (Horizon) is down: deposits still confirm; only payout records wait.

## Requirements *(mandatory)*

### One confirmation path (#56, #58, #59)

- **FR-001**: A webhook, the scheduler and the page MUST all reach the same confirmation, which reads the chain itself and moves
  the order only through the single transition function; an event MUST only signal (`OD-T11`, `OD-T20`, P-9, BR-16).
- **FR-002**: The time limits of a transaction MUST follow the F-04 rule: only the network ends a transaction, never the
  platform's clock (#48, `OD-T11`).
- **FR-003**: Repeating any confirmation MUST change nothing (BR-16, TW-WH-6).

### Receiver (#54)

- **FR-004**: The receiver MUST accept only deliveries whose Standard Webhooks signature, computed over the exact bytes
  received, matches one of the signatures sent, compared in constant time (TW-WH-4, TW-WH-5).
- **FR-005**: It MUST refuse, before reading the whole body, a body above a fixed size, and refuse a timestamp more than 5
  minutes from the platform's clock (TW-WH-4).
- **FR-006**: The body MUST be read as data only after the signature passes. After a valid signature, only a body that is not
  usable at all (not JSON, not an object) MAY be refused. An unknown type or shape MUST be answered with success and stored
  as ignored with its reason (TW-WH-7, TW-WH-8).
- **FR-007**: A refusal MUST store nothing and explain nothing; the body MUST never be logged (`BFF_SECURITY`).
- **FR-008**: An accepted event MUST be answered with success well within 15 seconds (TW-WH-7).

### Inbox (#55)

- **FR-009**: Each event MUST be stored once, by its envelope id, before the answer, with the envelope fields only, never the
  escrow copy (`OD-T20`, TW-WH-6).
- **FR-010**: Processing MUST happen after the answer and record its status, attempts and a short reason; a stop or an error
  in between MUST leave the event ready for the scheduler.
- **FR-011**: Events of escrows that are not an order's, of another network, and of types that need no action MUST be stored as
  ignored (TW-WH-8, TW-WH-9).

### Processing (#56)

- **FR-012**: Each event type MUST be handled as escrow-integration §8 says; `deposited` and not `funded` MUST trigger the
  deposit check (TW-WH-9).
- **FR-013**: An event whose transaction the platform sent MUST confirm that transaction; any other effect MUST go through the
  outside-action check of FR-021.
- **FR-014**: The frozen order conditions MUST never be changed by an event (BR-07).

### Money (#57)

- **FR-015**: Every deposit, payout to the buyer, return to the seller, excess return, protocol fee and platform fee of an
  order's escrow MUST be recorded once, by transaction and kind, with the amount the chain shows (BR-02, data-model §3).
- **FR-016**: The movements of a confirmed transaction MUST be recorded in the same database transaction that confirms it.
- **FR-017**: Fees charged when the remaining funds are withdrawn MUST be recorded as fees (G-11), whatever the owner decides
  about who pays them.
- **FR-018**: For a settled order, deposits MUST equal the sum of all other movements. A difference MUST raise an alert,
  never a hold.
- **FR-028**: Only the order's asset MUST count as money, in deposits and in payouts. Any other token MUST never create a
  record, change a balance or raise an alert (BR-02).
- **FR-029**: Confirming a deposit MUST NOT depend on the chain-history service that payout records use.

### Scheduler (#58)

- **FR-019**: One route, called on a schedule, MUST require the scheduler secret, stop within a time budget and a batch size,
  and be safe to run twice at once (`OD-T05`).
- **FR-020**: Each run MUST re-check sent and expired transactions by the network rule, retry stored events not yet
  processed, reconcile open orders through the escrow's event history, delete old sign-in challenges, and log what it did.
- **FR-030**: The scheduler MUST bound its calls to Trustless Work per run, MUST stop them at the first rate limit and wait
  as told, and MUST serve open orders before closed ones.

### Outside actions (#59)

- **FR-021**: An on-chain effect the app did not send MUST be accepted only when the transition is allowed for that signer,
  state and moment and the platform can verify that kind of effect; then it MUST be confirmed through FR-001 (G-14, §5).
- **FR-022**: Otherwise the platform MUST record an integrity alert in the audit log. It MUST also put the order on hold,
  keeping its state, when the effect moved money, changed a role or the configuration, or came from the platform's keys
  (business-context §5 closed, BR-03; scope pending the owner, `research.md` §9).
- **FR-031**: Someone who holds no role in an order MUST never be able to cause an alert or a hold on it.
- **FR-023**: On hold, no new action MUST start and the platform MUST move the order no further; sent transactions are still
  settled by the network and their money recorded.
- **FR-024**: Changes to the escrow's properties or milestones, and actions by the platform's own keys that the app did not
  send, MUST always raise the alert.
- **FR-025**: The operator MUST have written steps for an alert.

### Tooling (#60)

- **FR-026**: One command MUST send a locally signed test event to the local receiver, with options for a duplicate, a bad
  signature and an old timestamp; one command MUST call the scheduler locally every 30 seconds.
- **FR-027**: The guide MUST cover the tunnel, the Backoffice endpoint `/api/webhooks/trustless-work`, secret rotation and
  recovery after an outage.

### Key Entities

- **Webhook event**: one stored envelope, its order if known, status, attempts and short reason. Exists since F-09.
- **Money movement**: one confirmed movement of an order's funds, by transaction and kind. Exists since F-09.
- **Audit log**: gains the integrity alert entries. Exists since F-09.
- **Order**: gains the hold mark (when and why). **Escrow**: gains when it was last reconciled (see `data-model.md`).

## Success Criteria *(mandatory)*

- **SC-001**: On testnet with a tunnel, a deposit confirms from the webhook alone (manual, needs a tunnel).
- **SC-002**: With webhooks off, the same deposit confirms within two scheduler runs.
- **SC-003**: Duplicate, late, out-of-order and forged deliveries, in tests, never produce a wrong state or a second effect.
- **SC-004**: A valid delivery is answered in under one second locally.
- **SC-005**: For every settled test order, deposits equal the other movements to the 7th decimal.
- **SC-006**: A direct dispute is accepted and an early release raises an alert and a hold, in tests.
- **SC-008**: In tests, a stranger's foreign token, dust deposits and TTL extension raise no alert and no hold, and leave a
  settled order balanced.
- **SC-007**: A developer without a tunnel tests the receiver in under five minutes following the guide.

## Assumptions

- Testnet only (`OD-T08`). Trustless Work v2 Standard Webhooks as documented on 2026-12-24 (`research.md` §1).
- The deposit check of #50 (`recheckDeposit`) is merged before the processing of `deposited` is built.
- The scheduler is called by an external caller every minute in a deployment (`OD-T05`); locally by a command.

## Out of Scope

Webhooks sent by this app to others; email or push notifications (#53). The actions of F-05, F-06 and F-07 and their
verifiers (they plug into what this feature builds, `plan.md` §Plug-ins). A screen for alerts; how a held order ends is an
owner decision (`research.md` §9, D-2).

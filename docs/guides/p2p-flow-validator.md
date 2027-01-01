# Artifact Brief — P2P Escrow Flow Validator

Self-contained brief for generating an interactive artifact (e.g. a Claude artifact) that
simulates the P2P order flow on Trustless Work v2 and validates that the designed rules
hold. Paste this whole file as the prompt. It needs no access to the repository.

Source documents (for humans): `docs/product/business-context.md` v1.2.0,
`docs/product/domain-model.md`, `docs/engineering/escrow-integration.md`, `docs/platforms/trustless-work.md`.

---

## 1. Prompt

Build a **single-file React artifact** (TypeScript, Tailwind, no backend, no network
calls) called **"P2P Escrow Flow Validator"**. It simulates one P2P order end to end:
the business state machine, the Trustless Work escrow it drives, the wallets that sign,
the webhook events that arrive, and the order history. Every action must be checked
against the rules in this brief, and forbidden actions must be **blocked with the
reason and the rule id** instead of executing. Include a **scenario runner** that plays
the scripted scenarios of §9 and shows pass/fail for each expected outcome.

Everything is simulated in memory: no real Stellar, no real API. Use the exact names,
states, actions and rule ids below.

---

## 2. Domain in one paragraph

A P2P is a direct exchange: the **seller** deposits an asset (Testnet USDC) into a
Trustless Work **single-release escrow**; the **buyer** pays the seller off-platform in
fiat; the buyer marks the order paid; the seller confirms and the asset is released to
the buyer. If they disagree, an **arbiter** decides: release to the buyer or return to
the seller. The **platform** connects the parties, enforces rules and time limits, and
never holds or redirects the asset.

---

## 3. Order states (closed table)

| State | Meaning | Allowed next states |
| --- | --- | --- |
| `CREATED` | Order accepted, no asset in custody | `IN_CUSTODY`, `CANCELLED` |
| `IN_CUSTODY` | Asset verified in escrow, waiting for payment | `PAYMENT_MARKED`, `CANCELLED`, `IN_DISPUTE` |
| `PAYMENT_MARKED` | Buyer states they paid | `COMPLETED`, `IN_DISPUTE` |
| `IN_DISPUTE` | Waiting for the arbiter | `COMPLETED`, `CANCELLED` |
| `COMPLETED` | Asset delivered to buyer (final) | — |
| `CANCELLED` | Order voided; any custody returned to seller (final) | — |

Any transition outside this table is rejected. There is **no intermediate state** (for
example, no "approved but not released", no "cancelling"); pending on-chain work is
shown as pending escrow transactions while the order keeps its state.

---

## 4. Business rules (show the id on every block)

| Id | Rule |
| --- | --- |
| BR-01 | Buyer must not pay before `IN_CUSTODY`; payment details hidden until then. Deposit proven on-chain. |
| BR-02 | Principal goes only to buyer or seller. Every settlement is net of the disclosed fees. Leftover or late funds (≥ 0.01, ≤ 7 days after completion or cancellation) return to the seller. |
| BR-03 | Nobody, including the platform, moves the asset outside these rules. |
| BR-04 | Asset released to buyer only by seller confirmation or arbiter decision. |
| BR-05 | Payment notice is not proof and never releases the asset. |
| BR-06 | Release is irreversible. |
| BR-07 | Order conditions never change after creation (no escrow `update` / `manage-milestones`). |
| BR-08 | Every waiting step has a time limit. |
| BR-09 | Deposit or payment-notice timeout → `CANCELLED`; no dispute from the payment deadline on. |
| BR-10 | Buyer may cancel before marking paid only with an explicit "I have not sent money" declaration. Three custody cancellations as buyer in 24 h → 24 h without new buyer orders. |
| BR-11 | Either party may cancel in `CREATED`; seller may never cancel once `IN_CUSTODY`. |
| BR-12 | After `PAYMENT_MARKED`, no automatic cancel/release; confirmation timeout → `IN_DISPUTE`. |
| BR-13 | Both parties can open a dispute from `IN_CUSTODY` (before the payment deadline) or `PAYMENT_MARKED`. |
| BR-14 | During a dispute the asset stays in custody; timers do not move it. |
| BR-15 | Arbiter decides on evidence: release to buyer or return to seller (no principal split). |
| BR-16 | Every state change is recorded with actor and time, together with the state. |

Time limits: deposit **15 min**, payment window **per offer (default 30 min)**,
confirmation **60 min**, dispute SLA **48 h alert only (no transition)**.

---

## 5. Wallets and escrow roles

| Wallet | Escrow role(s) | Signs |
| --- | --- | --- |
| Buyer `GBUY…` | `receiver`, `serviceProviders[0]` | `change-milestone-status`, `dispute` |
| Seller `GSEL…` | `approvers[0]`, `releaseSigners[0]`, funder | `deploy`, `fund`, `approve-and-release-milestones`, `dispute` |
| Platform `GPLA…` | `platform` (fee receiver) | `dispute` for system flows (server key) |
| Arbiter `GARB…` | `disputeResolvers[0]` | `resolve-dispute` for party/timeout disputes |
| Settlement resolver `GSET…` | `disputeResolvers[1]` | `resolve-dispute` for platform cancellations (100 % to seller), `withdraw-remaining-funds` (server key) |
| Admin `GADM…` | `admin` | **Never signs** (cold key) |

Role invariants (validate when building the deploy config; violation blocks deploy):

- Admin differs from every other role address.
- Dispute resolvers overlap with no other role.
- Buyer ≠ seller; neither equals any platform-controlled address.
- No duplicate address inside a role list; each list ≤ 5.

Deploy payload built by the platform, signed by the seller:

```json
{
  "signer": "GSEL…",
  "engagementId": "<orderId>",
  "title": "P2P order <orderId>",
  "description": "100 USDC, protocol fee 0.3 %, platform fee 1 %",
  "amount": 100,
  "platformFee": 1,
  "trustline": { "symbol": "USDC", "address": "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" },
  "roles": {
    "receiver": "GBUY…",
    "serviceProviders": ["GBUY…"],
    "approvers": ["GSEL…"],
    "releaseSigners": ["GSEL…"],
    "disputeResolvers": ["GARB…", "GSET…"],
    "platform": "GPLA…",
    "admin": "GADM…",
    "observers": []
  },
  "milestones": [{ "description": "Buyer pays seller off-chain", "status": "pending", "approvalsTarget": 1 }]
}
```

---

## 6. Fees

- Protocol fee **0.3 %** + platform fee **`platformFeePercent`** (default 1 %, editable
  before order creation, then frozen).
- Applied to **every settlement**: release to buyer and return to seller.
- `net = amount × (1 − (0.3 + platformFeePercent) / 100)`.
- Example: amount 100, platform fee 1 % → net 98.70; fees 0.30 + 1.00.
- Show gross, fees and net on every settlement.

---

## 7. Actions

Each button runs: **actor check → state check → guard checks → escrow steps (build →
sign → submit → confirm) → state + history write**. The new state is written **only
after confirmation**. Blocked actions show the reason and rule id.

| Id | Actor | Action | From → to | Escrow steps (signer) | Guards |
| --- | --- | --- | --- | --- | --- |
| B-1 / S-1 | Buyer / seller | Accept offer | — → `CREATED` | none (no escrow yet) | not the offer author |
| B-3 | Buyer | Cancel before deposit | `CREATED` → `CANCELLED` | none; if partial balance > 0: `dispute` (platform) → `resolve-dispute` all to seller (settlement) | declaration required (BR-10) |
| S-3 | Seller | Cancel before deposit | `CREATED` → `CANCELLED` | same as B-3 | BR-11 |
| S-4 | Seller | Deposit | `CREATED` → `IN_CUSTODY` | `deploy` (seller) → `fund` (seller) → verification §8 | role invariants; seller trustline |
| B-5 | Buyer | Mark paid | `IN_CUSTODY` → `PAYMENT_MARKED` | `change-milestone-status` index 0 → `payment_marked` (buyer) | BR-05: never releases |
| B-6 | Buyer | Cancel in custody | `IN_CUSTODY` → `CANCELLED` | `dispute` reason `CANCELLATION` (platform) → `resolve-dispute` all to seller (settlement) | declaration required (BR-10) |
| B-7 / S-6 | Buyer / seller | Open dispute | `IN_CUSTODY`/`PAYMENT_MARKED` → `IN_DISPUTE` | `dispute` reason `PARTY_DISPUTE` (that party) | BR-13 |
| S-5 | Seller | Confirm payment | `PAYMENT_MARKED` → `COMPLETED` | `approve-and-release-milestones [0]` (seller), atomic | BR-04 |
| B-8 / S-7 | Buyer / seller | Submit evidence | `IN_DISPUTE` | none | stays in app, never on-chain |
| A-2 | Arbiter | Decide for buyer | `IN_DISPUTE` → `COMPLETED` | `resolve-dispute`: amount → buyer, excess → seller (arbiter) | arbiter is not a party |
| A-3 | Arbiter | Decide for seller | `IN_DISPUTE` → `CANCELLED` | `resolve-dispute`: whole balance → seller (arbiter) | arbiter is not a party |
| P-4 | Platform (timer) | Deposit timeout | `CREATED` → `CANCELLED` | return partial balance if any | 15 min elapsed |
| P-5 | Platform (timer) | Payment timeout | `IN_CUSTODY` → `CANCELLED` | `dispute` `CANCELLATION` (platform) → `resolve-dispute` to seller (settlement) | offer window elapsed |
| P-6 | Platform (timer) | Confirmation timeout | `PAYMENT_MARKED` → `IN_DISPUTE` | `dispute` `CONFIRMATION_TIMEOUT` (platform) | 60 min elapsed |
| P-8 | Platform | Return excess | after `COMPLETED` by release | `withdraw-remaining-funds` excess → seller (settlement) | balance > amount |
| P-10 | Platform (timer) | Dispute SLA | `IN_DISPUTE` (no change) | none | alert at 48 h only |

Always-forbidden examples the UI must block:

- Seller cancels in `IN_CUSTODY` (BR-11).
- Seller confirms before `PAYMENT_MARKED` (§3 table).
- Buyer releases funds, or a payment notice releasing (BR-04, BR-05).
- Any timer moving `PAYMENT_MARKED` to `CANCELLED`/`COMPLETED`, or moving `IN_DISPUTE` (BR-12, BR-14).
- Any action on a final state.
- Any escrow `update`, `manage-milestones` or admin signature (BR-07).
- Arbiter splitting principal between buyer and seller (BR-15).
- Any distribution to an address other than the order's buyer or seller (BR-03).
- Any action while an accepted cancellation is still settling (order locked).

---

## 8. Escrow mechanics to simulate

**Transaction lifecycle** (show each as a card in an escrow panel):
`BUILT` (txHash stored) → `SUBMITTED` → `CONFIRMED` | `FAILED`. The sign step offers:
"Sign as built", "Tamper (re-prepare)" and "Reject". Tampering changes the hash and the
server **must refuse to submit** it (hash ≠ stored txHash). Rejecting leaves the order
unchanged.

**Submit results**: `STELLAR_TX_SUBMITTED`; deploy success returns `contractId`;
`STELLAR_TX_SUBMITTED_INDEXER_LAGGING` counts as submitted but still needs confirmation.
Offer a toggle to simulate indexer lag and a toggle to simulate a TW error code
(e.g. `ESCROW_NOT_COMPLETED`, `ESCROW_ALREADY_IN_DISPUTE`, `TOKEN_BALANCE_INSUFFICIENT`)
which marks the transaction `FAILED` and keeps the state.

**Escrow state panel**: `contractId`, `status` (`active` / `disputed` / `released`),
`amount`, `balance`, milestone status, milestone approved, disputed flag, released flag,
`anomalies` list, deposits trail (`fromAddress`, amount), `lastLedgerSeq`.

**Contract rules**: release/approve-and-release require the milestone approved and no
dispute; dispute is rejected if already disputed or released and from a resolver;
`resolve-dispute` requires a dispute and **sum of distributions = balance**;
`withdraw-remaining-funds` only after release or resolution; resolution is terminal.

**Deposit verification (BR-01)** — `CREATED` → `IN_CUSTODY` only when all pass (show a
checklist):

1. `contractId` equals this order's deploy.
2. `anomalies` empty, type `single-release`, version `v2`.
3. `engagementId` = order id.
4. Roles, amount, platform fee, asset and single milestone (`approvalsTarget` 1) match §5.
5. Not disputed, not released.
6. Balance ≥ order amount (partial funding keeps `CREATED`).
7. Deposits from the seller wallet add up to at least the order amount.

**Webhooks** (show an event log with id, type, ledgerSeq; deliveries can be duplicated,
reordered or forged via controls):

| Event | Effect |
| --- | --- |
| `escrow.initialized` | link `contractId` |
| `escrow.funded` + `escrow.deposited` (same txHash) | verification uses `deposited` and `escrow.balance`; `funded` ignored for balance |
| `escrow.milestone_status_changed` | confirm `PAYMENT_MARKED` |
| `escrow.milestone_approved` | no transition |
| `escrow.released` | confirm `COMPLETED` |
| `escrow.disputed` | confirm the pending dispute/cancellation step |
| `escrow.dispute_resolved` | confirm `COMPLETED` or `CANCELLED` from the distribution |
| `escrow.withdrawn` | record excess return, no transition |
| `escrow.updated`, `escrow.milestones_managed` | **integrity alert** (BR-07), no transition |
| unknown type | store and ignore |

Webhook handling rules: invalid signature → rejected, nothing stored; duplicate `id` →
ignored; event with `lastLedgerSeq` older than stored → ignored; confirmation is
idempotent (a webhook and a poll confirming the same tx produce one history entry).

---

## 9. Validation scenarios (scenario runner)

Each scenario resets the simulation, runs the steps and asserts the expected outcomes.
Defaults: amount 100 USDC, platform fee 1 %.

| # | Scenario | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Happy path | accept → deposit (deploy, fund 100) → mark paid → confirm | `COMPLETED`; buyer net 98.70; fees 1.30; 4 history entries; seller signed 3 txs, buyer 1 |
| 2 | Cancel before deposit | accept → seller cancels | `CANCELLED`; no escrow; no on-chain tx |
| 3 | Buyer cancel without declaration | accept → buyer cancels without declaration | blocked, BR-10 |
| 4 | Partial deposit then timeout | accept → deploy → fund 40 → advance 15 min | stays `CREATED` until timeout; then platform dispute + settlement resolve 40 → seller (net of fees); `CANCELLED` |
| 5 | Buyer cancels in custody | happy path to `IN_CUSTODY` → buyer cancels with declaration | platform `dispute` (`CANCELLATION`) → settlement resolve 100 → seller; seller receives 98.70; `CANCELLED`; no `IN_DISPUTE` in history |
| 6 | Seller cancels in custody | to `IN_CUSTODY` → seller cancels | blocked, BR-11 |
| 7 | Payment timeout | to `IN_CUSTODY` → advance 30 min | `CANCELLED` via platform dispute + settlement resolve |
| 8 | Confirmation timeout | to `PAYMENT_MARKED` → advance 60 min | platform `dispute` (`CONFIRMATION_TIMEOUT`); `IN_DISPUTE`; never `CANCELLED`/`COMPLETED` by timer |
| 9 | Dispute won by buyer | to `PAYMENT_MARKED` → buyer disputes → arbiter decides buyer | `COMPLETED`; distribution 100 → buyer |
| 10 | Dispute won by seller | to `IN_CUSTODY` → seller disputes → arbiter decides seller | `CANCELLED`; distribution 100 → seller |
| 11 | Arbiter split attempt | in `IN_DISPUTE` → arbiter sends 50/50 | blocked, BR-15 |
| 12 | Excess funds | fund 105 → … → confirm | release pays 100 (net 98.70) to buyer; P-8 withdraws 5 → seller |
| 13 | Excess with dispute for buyer | fund 105 → dispute → arbiter buyer | distribution 100 → buyer, 5 → seller; sum = balance |
| 14 | Payment notice does not release | to `PAYMENT_MARKED` | escrow `released` = false; balance unchanged (BR-05) |
| 15 | Seller confirms early | in `IN_CUSTODY` → seller confirms | blocked (§3 table) |
| 16 | Tampered XDR | any action → sign "tamper" → submit | submit refused; tx stays `BUILT`/`FAILED`; state unchanged |
| 17 | Indexer lag | deposit with lag on | tx `SUBMITTED`, order stays `CREATED` until poll/webhook confirms |
| 18 | Duplicate & out-of-order webhooks | replay `escrow.released` twice, then an older `escrow.deposited` | one `COMPLETED` entry; older event ignored |
| 19 | Forged webhook | send `escrow.released` with bad signature | rejected; nothing stored; state unchanged |
| 20 | Admin update | inject `escrow.updated` | integrity alert BR-07; no transition |
| 21 | Anomalous escrow | deposit with `anomalies` non-empty | verification fails; stays `CREATED` |
| 22 | Third-party funder | fund from `GXXX…` | verification fails check 7; stays `CREATED` |
| 23 | Role overlap | set arbiter = seller before deploy | deploy blocked (role invariants) |
| 24 | Final state is final | in `COMPLETED` try every action | all blocked |
| 25 | Dispute SLA | in `IN_DISPUTE` → advance 48 h | alert shown; state unchanged (BR-14) |

---

## 10. UI requirements

- **Header**: order id, current state badge, amount, fee breakdown, simulated clock with
  "+1 min / +15 min / +30 min / +60 min / +48 h" buttons and active deadlines.
- **Actor switcher**: Buyer, Seller, Arbiter, Platform. Buttons show only actions
  relevant to the selected actor but forbidden ones remain clickable to show the block.
- **State machine diagram**: the six states with allowed edges; current state
  highlighted; last transition animated.
- **Escrow panel** (§8), **transactions panel** (cards with status and signer),
  **webhook log** with controls (duplicate, reorder, forge, inject event),
  **history table** (from, to, actor, time, reason, txHash).
- **Blocked-action toast/panel**: reason + rule id.
- **Scenario runner**: list of §9 scenarios, "Run" / "Run all", per-assertion pass/fail,
  summary count.
- **Visual style** (project design system, `docs/design/ui-style-guide.md`):
  - Light and dark mode; calm neutral background, lots of whitespace.
  - Single accent `#006EE6`: one highlighted word or figure per block, one primary button per view.
  - Headlines in Archivo Medium, UPPERCASE, ≤ 9 words; labels, amounts, dates, addresses,
    hashes and tables in IBM Plex Mono, uppercase with wide tracking (~0.18em, ~11 px).
  - Cards with 1 px borders and 1.625rem radius; inputs 0.875rem radius; pill buttons.
  - Soft card shadow in light mode only; no gradients, glow, blur or heavy shadows.
  - Hover raises border luminosity; focus shows a visible 1 px accent ring.

## 11. Acceptance criteria

- All 25 scenarios pass in "Run all".
- No transition outside the §3 table can be produced by any button combination.
- Every state change has exactly one history entry with actor and time.
- Every settlement shows gross, protocol fee, platform fee and net, and principal only
  ever reaches buyer or seller.
- The order state never changes before the corresponding escrow transaction is
  `CONFIRMED`.

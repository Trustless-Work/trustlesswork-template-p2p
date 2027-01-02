# Domain Model

Entities, actors and the actions each actor may perform. Derived from
[`business-context.md`](business-context.md) (canonical) and
[`escrow-integration.md`](../engineering/escrow-integration.md) (custody mechanics). The database schema
lives in [`data-model.md`](../engineering/data-model.md); this file fixes **meaning, ownership and
permissions**.

## 1. Actors

| Actor | Who | Identified by | Signs on-chain with |
| --- | --- | --- | --- |
| **Buyer** | User who receives the asset and pays fiat | Session (`OD-T01`) | Own Cavos wallet |
| **Seller** | User who delivers the asset and receives fiat | Session | Own Cavos wallet |
| **Arbiter** | Platform operator (`OD-B06`) | Session whose address is `ARBITER_WALLET_ADDRESS` | Arbiter wallet |
| **Platform** | The system: route handlers, scheduler, webhook processor | Internal actor `platform` | Platform wallet, settlement resolver |

A user is buyer or seller **per order**, decided by who delivers the asset, never by who
published the offer (§2). A user is never both on the same order, and an arbiter is never
a party to any order.

## 2. Entities

| Entity | Meaning | Key attributes | Owner feature |
| --- | --- | --- | --- |
| **User** | A person, identified by one Stellar address proven by signature (`OD-T01`). That address is used in escrow roles. | wallet address (`G…`), display name | F-01 |
| **Session** | A signed-in device. | user, token hash, expiry, revocation | F-01 |
| **Payment account** | Where a seller receives fiat. | user, payment method, currency, label, encrypted details | F-11 |
| **Offer** | Published conditions for exchanges (`OD-B08`). | author, direction (`SELL` or `BUY`, `OD-B10`), asset, fiat currency, fixed price, min and max per order, liquidity pool (total and available), payment methods (closed catalog), payment window (`OD-B02`), status | F-02 |
| **Order** | One deal between a buyer and a seller, created from an offer. Conditions frozen at creation (BR-07). | offer, buyer, seller, buyer and seller wallet addresses, asset amount, fiat amount, price, payment method and details, `protocolFeePercent`, `platformFeePercent`, estimated net amount, deposit / payment / confirmation deadlines, state (§5 of the business context) | F-03 |
| **Order transition** | Immutable history entry, written in the same transaction as the state (BR-16). | order, from state, to state, actor (user or `platform`), actor role, timestamp, reason code, related `txHash` | F-03 |
| **Escrow** | Reference to the order's Trustless Work escrow (`OD-T19`). Its details are fetched, never copied. | order, `contractId`, network, type, deploy `txHash` | F-04 |
| **Money movement** | Confirmed movement of the asset: deposit, payout, return, excess or fee. Append-only. | order, kind, amount, from, to, `txHash`, ledger | F-13 |
| **Audit log** | Every mutating request, including rejected ones. Append-only. | request id, actor, action, entity, outcome | F-09 |
| **Escrow transaction** | One built escrow action and its fate (`engineering/escrow-integration.md` §6). | order, action, expected signer, `txHash`, `unsignedXdr`, status (`BUILT`, `SUBMITTED`, `CONFIRMED`, `FAILED`, `EXPIRED`), TW error `code`, ledger | F-04 |
| **Escrow event** | Webhook inbox entry (`engineering/escrow-integration.md` §8). Envelope only (`OD-T20`). | envelope `id` (unique), type, `contractId`, `txHash`, `ledgerSeq`, `txIndex`, `eventIndex`, status, received and processed timestamps | F-13 |
| **Cancellation declaration** | The buyer's explicit "I have not sent any money" (BR-10, `OD-B04`). | order, buyer, declaration text version, timestamp | F-06 |
| **Dispute** | The dispute record of an order. | order, opened by (buyer, seller or `platform`), reason code, opened at, decision (`BUYER` or `SELLER`), decided by (arbiter), decided at, resolution `txHash` | F-07 |
| **Evidence** | Payment receipt (`OD-B14`) or dispute material (`OD-B07`). Append-only; see [`evidence.md`](../engineering/evidence.md). | order, dispute (if any), submitted by, context, kind (`FILE` image/PDF, `BANK_REFERENCE`, `NOTE`), content or storage key, SHA-256, timestamp | F-14 |
| **Chat message** | In-order message between buyer and seller (`OD-B11`). | order, author, body, timestamp | F-05 |

Offer lifecycle (business context §5 covers orders only; confirmed in `specs/006-offers/spec.md`):

- `ACTIVE` → `WITHDRAWN` by the author. A withdrawn offer accepts no new orders; existing
  orders continue.
- Accepting an offer **reserves** the order's asset amount from the available liquidity;
  a `CANCELLED` order returns it; a `COMPLETED` order consumes it. An offer whose available
  liquidity is below its minimum accepts no new orders.

Privacy: seller payment details are shown to the buyer only from `IN_CUSTODY`
(`OD-B09`). Nothing personal is written on-chain (`engineering/escrow-integration.md` §1).

## 3. Actions

Each action names the state it needs, the state it produces, the on-chain step and its
signer, and the rules it implements. The server enforces every precondition
(`BFF_SECURITY.mdc`); the UI only mirrors them.

### Buyer

| # | Action | From → to | On-chain (signer) | Rules |
| --- | --- | --- | --- | --- |
| B-1 | Accept a sell offer (refused during a buyer pause, `OD-B24`) | — → `CREATED` | — | §4.2, BR-07, BR-10 |
| B-2 | Publish or withdraw a buy offer | (offer) | — | §2, `OD-B10` |
| B-3 | Cancel before deposit, with no-payment declaration | `CREATED` → `CANCELLED` | — (return to seller via platform if a partial deposit exists) | BR-10, BR-11 |
| B-4 | View seller payment details | `IN_CUSTODY`, `PAYMENT_MARKED`, `IN_DISPUTE` | — | `OD-B09` |
| B-5 | Mark paid, with an optional receipt | `IN_CUSTODY` → `PAYMENT_MARKED` | `change-milestone-status` (buyer) | BR-01, BR-05, `OD-B14` |
| B-6 | Cancel before marking paid, with no-payment declaration | `IN_CUSTODY` → `CANCELLED` | `dispute` (platform wallet) → `resolve-dispute` to seller (settlement resolver) | BR-10, `OD-T04` |
| B-7 | Open dispute | `IN_CUSTODY` (before the payment deadline) / `PAYMENT_MARKED` → `IN_DISPUTE` | `dispute` (buyer) | BR-13, `OD-B25` |
| B-8 | Submit evidence | `IN_DISPUTE` | — | BR-15, `OD-B07` |
| B-9 | Send chat message | any non-final state | — | `OD-B11` |

### Seller

| # | Action | From → to | On-chain (signer) | Rules |
| --- | --- | --- | --- | --- |
| S-1 | Accept a buy offer | — → `CREATED` | — | §4.2, BR-07 |
| S-2 | Publish or withdraw a sell offer | (offer) | — | §2, `OD-B10` |
| S-3 | Cancel before deposit | `CREATED` → `CANCELLED` | — (return via platform if a partial deposit exists) | BR-11, `OD-B01` |
| S-4 | Deposit | `CREATED` → `IN_CUSTODY` | `deploy` then `fund` (seller); platform verifies | §4.3, BR-01, BR-03 |
| S-5 | Confirm payment received | `PAYMENT_MARKED` → `COMPLETED` | `approve-and-release-milestones` (seller) | BR-04, BR-06 |
| S-6 | Open dispute | `IN_CUSTODY` (before the payment deadline) / `PAYMENT_MARKED` → `IN_DISPUTE` | `dispute` (seller) | BR-13, `OD-B25` |
| S-7 | Submit evidence | `IN_DISPUTE` | — | BR-15, `OD-B07` |
| S-8 | Send chat message | any non-final state | — | `OD-B11` |

The seller can **never** cancel from `IN_CUSTODY` (BR-11) or release before
`PAYMENT_MARKED` (§5).

### Arbiter

| # | Action | From → to | On-chain (signer) | Rules |
| --- | --- | --- | --- | --- |
| A-1 | Review a dispute: chat, evidence, history, on-chain data | `IN_DISPUTE` | — | BR-15 |
| A-2 | Decide for the buyer | `IN_DISPUTE` → `COMPLETED` | `resolve-dispute`: order amount to buyer, excess to seller (arbiter wallet) | BR-04, BR-15 |
| A-3 | Decide for the seller | `IN_DISPUTE` → `CANCELLED` | `resolve-dispute`: whole balance to seller (arbiter wallet) | BR-15 |

The arbiter cannot split principal between the parties (BR-02, BR-15) and cannot act on
an order where it is a party (never possible by §2 of `engineering/escrow-integration.md`).

### Platform

| # | Action | From → to | On-chain (signer) | Rules |
| --- | --- | --- | --- | --- |
| P-1 | Freeze conditions and fees into the order | at creation | — | BR-07, `OD-B13` |
| P-2 | Build, verify and submit escrow transactions | — | relays user-signed XDR | `engineering/escrow-integration.md` §6 |
| P-3 | Verify deposit | `CREATED` → `IN_CUSTODY` | reads | BR-01 |
| P-4 | Deposit timeout (15 min) | `CREATED` → `CANCELLED` | return partial deposit if any, from 0.01 (`OD-B26`) | BR-08, BR-09, `OD-B02` |
| P-5 | Payment-window timeout (offer window) | `IN_CUSTODY` → `CANCELLED` | `dispute` (platform wallet) → `resolve-dispute` to seller (settlement resolver) | BR-09, `OD-T04` |
| P-6 | Confirmation timeout (60 min) | `PAYMENT_MARKED` → `IN_DISPUTE` | `dispute` (platform wallet) | BR-12, `OD-T15` |
| P-7 | Execute an accepted buyer cancellation (B-6) | `IN_CUSTODY` → `CANCELLED` | same as P-5 | BR-10 |
| P-8 | Return excess or late funds after settlement (from 0.01, up to 7 days after closing) | final states | `withdraw-remaining-funds` to seller (settlement resolver); on a cancelled escrow never resolved, `dispute` (platform wallet) → `resolve-dispute` to seller | BR-02, `OD-B22`, `OD-B23`, `OD-B26` |
| P-9 | Ingest webhooks and reconcile | confirms pending transitions | reads | BR-16 |
| P-10 | Dispute SLA alert (48 h) | none — alert only | — | BR-14, `OD-B03` |

Platform actions never take a path the business context does not allow: timeouts never
move `PAYMENT_MARKED` or `IN_DISPUTE` toward release or cancellation (BR-12, BR-14).

## 4. Permission matrix

Who may start which transition. Anything not listed is forbidden.

| From \ To | `IN_CUSTODY` | `PAYMENT_MARKED` | `IN_DISPUTE` | `COMPLETED` | `CANCELLED` |
| --- | --- | --- | --- | --- | --- |
| `CREATED` | Seller (deposit), confirmed by platform | — | — | — | Buyer (with declaration), seller, platform (timeout) |
| `IN_CUSTODY` | — | Buyer | Buyer, seller (before the payment deadline) | — | Buyer (with declaration), platform (timeout) |
| `PAYMENT_MARKED` | — | — | Buyer, seller, platform (timeout) | Seller | — |
| `IN_DISPUTE` | — | — | — | Arbiter | Arbiter |

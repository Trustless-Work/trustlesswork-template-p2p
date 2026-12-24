# Data model: Orders and state machine (F-03)

One migration: `Order.idempotencyKey UUID NOT NULL UNIQUE`. The rest exists since F-09 (`docs/engineering/data-model.md` §5).

## Transitions

| Action (`TransitionReason`) | From | To | Actor | Time | Escrow step |
| --- | --- | --- | --- | --- | --- |
| `DEPOSIT_VERIFIED` | `CREATED` | `IN_CUSTODY` | seller | before the deposit deadline | `FUND` |
| `SELLER_CANCELLATION` | `CREATED` | `CANCELLED` | seller | — | if a partial deposit exists |
| `BUYER_CANCELLATION` | `CREATED` | `CANCELLED` | buyer, declared | — | if a partial deposit exists |
| `BUYER_CANCELLATION` | `IN_CUSTODY` | `CANCELLED` | buyer, declared | — | `RESOLVE_DISPUTE` |
| `DEPOSIT_TIMEOUT` | `CREATED` | `CANCELLED` | platform | after the deposit deadline | if a partial deposit exists |
| `PAYMENT_NOTICE` | `IN_CUSTODY` | `PAYMENT_MARKED` | buyer | before the payment deadline | `MARK_PAID` |
| `PAYMENT_TIMEOUT` | `IN_CUSTODY` | `CANCELLED` | platform | after the payment deadline | `RESOLVE_DISPUTE` |
| `PARTY_DISPUTE` | `IN_CUSTODY`, `PAYMENT_MARKED` | `IN_DISPUTE` | buyer, seller | — | `DISPUTE` |
| `SELLER_CONFIRMATION` | `PAYMENT_MARKED` | `COMPLETED` | seller | before the confirmation deadline | `APPROVE_AND_RELEASE` |
| `CONFIRMATION_TIMEOUT` | `PAYMENT_MARKED` | `IN_DISPUTE` | platform | after the confirmation deadline | `DISPUTE` |
| `ARBITER_FOR_BUYER` | `IN_DISPUTE` | `COMPLETED` | arbiter | — | `RESOLVE_DISPUTE` |
| `ARBITER_FOR_SELLER` | `IN_DISPUTE` | `CANCELLED` | arbiter | — | `RESOLVE_DISPUTE` |

`OFFER_ACCEPTED` writes the first entry (sequence 0). It is not a transition.

## What a transition writes

`state`, `version + 1`, and: `paymentDeadlineAt` (now + window) in `IN_CUSTODY`; `confirmationDeadlineAt` (now + 60 min) in
`PAYMENT_MARKED`; `closedAt` in a final state. `CANCELLED` adds the amount to `Offer.availableAmount`. One `OrderTransition` with
`sequence` = new version.

**Locks**: creating locks the payment account, then the offer. A transition updates the order, then the offer.

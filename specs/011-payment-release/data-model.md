# Data model: Payment, chat and release (F-05)

**No migration.** Every table, column and enum value F-05 needs is already in `prisma/schema.prisma` (develop 3d1f413).

| Entity | Used for | Fields read or written |
| --- | --- | --- |
| `Order` | Details, deadlines, state | `paymentDetailsCiphertext` (read, decrypted only for the buyer and the seller), `paymentDeadlineAt`, `confirmationDeadlineAt` (set by `moveOrder` on `PAYMENT_NOTICE`), `closedAt` (excess window), `holdAt` |
| `EscrowTransaction` | `MARK_PAID` (signer `BUYER`), `APPROVE_AND_RELEASE` (signer `SELLER`), `WITHDRAW_EXCESS` (signer `PLATFORM`, `requestedById` null) | Same lifecycle as F-04: `BUILT` → `SUBMITTED` → `CONFIRMED` / `FAILED` / `EXPIRED`; `submittedAt` is the time that counts against a deadline |
| `OrderTransition` | `PAYMENT_NOTICE` (→ `PAYMENT_MARKED`), `SELLER_CONFIRMATION` (→ `COMPLETED`) | Written by `moveOrder` with the transaction id |
| `MoneyMovement` | Release: `PAYOUT_TO_BUYER`, `PROTOCOL_FEE`, `PLATFORM_FEE`. Excess: `EXCESS_TO_SELLER`, `PROTOCOL_FEE`, `PLATFORM_FEE` | From Horizon effects (`payoutRowsOf`), unique `(escrowId, txHash, kind)` |
| `ChatMessage` | Chat | `orderId`, `authorId`, `body` (≤ 1000, cleaned), `createdAt`; index `(orderId, createdAt)` serves the pages (`before` / `after`, keyset on `(createdAt, id)`) and the frequency count |
| `AuditLog` | First reveal of the details | `action = "payment_details.reveal"`, `entityType = "Order"`, `entityId`, `actorId` = buyer, `outcome = SUCCESS`, metadata without details |
| `Evidence` | Receipt of *I have paid* | Existing F-14 rows, context `PAYMENT_RECEIPT`; only the id of the latest one goes on-chain |

## Constants (no table)

| Name | Value | Where | Decision |
| --- | --- | --- | --- |
| `DETAILS_STATES` | `IN_CUSTODY`, `PAYMENT_MARKED`, `IN_DISPUTE` | `src/domain/payment-details.ts` | `OD-B21` default |
| `MIN_EXCESS` | `0.01` | `src/domain/excess.ts` | `OD-B22` default |
| `EXCESS_WATCH_DAYS` | `7` | `src/domain/excess.ts` | `OD-B23` default |
| `CHAT_MAX_LENGTH` | `1000` | `src/domain/chat.ts` | #72 |
| `CHAT_RATE` | 10 messages / 60 s per person and order | `src/domain/chat.ts` | spec Clarifications |
| `MILESTONE_STATUS_PAID` | `"payment_marked"` | `src/domain/escrow-config.ts` | OD-T14 |
| `paymentReference(id)` | Last 8 hex characters of the id, `XXXX-XXXX` (32 random bits of uuid v7) | `src/domain/payment-details.ts` | FR-005, `research.md` §5 |

## Invariants

- Σ `DEPOSIT` = Σ `PAYOUT_TO_BUYER` + `EXCESS_TO_SELLER` + fees, once the order is settled and every excess has been
  returned (data-model §3).
- At most one `SUBMITTED` transaction per order (the existing partial unique index), so a release and an excess return
  never race.
- A `WITHDRAW_EXCESS` row only exists for a `COMPLETED` order whose `APPROVE_AND_RELEASE` is `CONFIRMED`.
- A step's effect is applied when an `OrderTransition` carries its `escrowTransactionId`. A `CONFIRMED` `MARK_PAID` or
  `APPROVE_AND_RELEASE` without one is pending, and the repair step of `reconcileOrder` applies it (FR-037).

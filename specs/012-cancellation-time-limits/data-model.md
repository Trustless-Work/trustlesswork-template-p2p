# Data model: Cancellation and time limits (F-06)

**No migration.** Every table, column, enum value and index F-06 needs is already in `prisma/schema.prisma`
(research §1).

| Entity | Used for | Fields read or written |
| --- | --- | --- |
| `Order` | Lock, deadlines, pause | `settlementIntent` (`BUYER_CANCELLATION`, `SELLER_CANCELLATION`, `DEPOSIT_TIMEOUT`, `PAYMENT_TIMEOUT`), `settlementIntentAt` (when the cancellation was accepted or the timeout decided; kept after `CANCELLED`; the buyer pause counts from it), `depositDeadlineAt`, `paymentDeadlineAt`, `confirmationDeadlineAt`, `holdAt`, `closedAt` (late-return window). Frozen conditions untouched (BR-07 trigger). |
| `CancellationDeclaration` | The buyer's declaration | `orderId` (unique), `buyerId`, `textVersion` = `"v1"`, `declaredAt`. Written in the same transaction as the intent. |
| `EscrowTransaction` | `DISPUTE` (signer `PLATFORM`, the platform wallet), `RESOLVE_DISPUTE` (signer `PLATFORM`, the settlement resolver), `WITHDRAW_EXCESS` (late return after a resolve) | `requestedById` null. Same lifecycle as F-04: `BUILT` → `SUBMITTED` → `CONFIRMED` / `FAILED` / `EXPIRED`. One `SUBMITTED` per order (`escrow_tx_one_in_flight`). The dispute's reason is derived, not stored: an intent → `CANCELLATION <orderId>`; `PAYMENT_MARKED` without intent → `CONFIRMATION_TIMEOUT <orderId>`. |
| `OrderTransition` | `BUYER_CANCELLATION`, `SELLER_CANCELLATION`, `DEPOSIT_TIMEOUT`, `PAYMENT_TIMEOUT` (→ `CANCELLED`), `CONFIRMATION_TIMEOUT` (→ `IN_DISPUTE`) | Written by `moveOrder` with actor and, for a return, the resolve's `escrowTransactionId`. Never a transition to `IN_DISPUTE` for a cancellation (FR-019). |
| `MoneyMovement` | Return: `RETURN_TO_SELLER`, `PROTOCOL_FEE`, `PLATFORM_FEE`. Late return by withdraw: `EXCESS_TO_SELLER` + fees | From Horizon effects (`movementsOf`), unique `(escrowId, txHash, kind)`. |
| `Dispute` | Confirmation timeout only | `orderId`, `openedByRole = PLATFORM`, `openedById` null, reason `CONFIRMATION_TIMEOUT`. No row for a cancellation's dispute (OD-T04). |
| `IntegrityAlert` | Wallet dispute after the payment deadline or after an intent; a build that is not the expected call | Existing codes (`OUTSIDE_ACTION_NOT_ALLOWED` without hold, `MONEY_MISMATCH` `PLATFORM_BUILD_UNEXPECTED`). |

## Constants (no table)

| Name | Value | Where | Decision |
| --- | --- | --- | --- |
| `DECLARATION_TEXT` / `DECLARATION_VERSION` | "I have not sent any money to the seller for this order." / `"v1"` | `src/domain/cancellation.ts` | OD-B04, FR-031 |
| `PAUSE_COUNT` | 3 | `src/domain/buyer-pause.ts` | OD-B24 |
| `PAUSE_WINDOW_HOURS` / `PAUSE_HOURS` | 24 / 24 | `src/domain/buyer-pause.ts` | OD-B24 |
| `WARNING_MS` | 5 min | `src/features/cancellation/utils/` (shared with the countdown) | FR-034, FR-042 |
| `MIN_EXCESS`, `EXCESS_WATCH_DAYS` | 0.01, 7 (now also for `CANCELLED`) | `src/domain/excess.ts` | OD-B22, OD-B23, OD-B26 |
| `LIMITS_CALLS` | 15 | `src/server/scheduler.ts` | research §7 |
| `TRUSTLESS_WORK_FEE_ADDRESS` | `GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF` (testnet, measured) | `src/domain/escrow-config.ts` | research §2 |

## Derived values (no column)

- **Buyer pause until**: from `OrderTransition` (`toState = CANCELLED`, reason `BUYER_CANCELLATION` or
  `PAYMENT_TIMEOUT`) joined to `Order` (`buyerId` = user, history has `IN_CUSTODY`), times = `settlementIntentAt`, last
  48 h. Three within 24 h → third + 24 h.
- **Is settling**: `settlementIntent` set and state not final (already in `findOrder`).
- **Cancelled by**: the last transition's reason and actor (FR-036).

## Invariants

- Σ `DEPOSIT` = Σ `RETURN_TO_SELLER` + `EXCESS_TO_SELLER` + fees, once a cancelled order is settled and every late
  deposit ≥ 0.01 within 7 days is returned. Anything below or later stays on-chain for an operator.
- A cancelled order's history has no `IN_DISPUTE`.
- While `settlementIntent` is set, the only move allowed is the intent's own (`checkTransition`).
- At most one `SUBMITTED` transaction per order, so a settlement, a late return and a party step never race in the app.
- A `RESOLVE_DISPUTE` or `DISPUTE` row signed by the platform pays or names only the order's escrow and seller (checked
  on the decoded XDR before signing).

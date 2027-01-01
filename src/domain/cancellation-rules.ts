import { DECLARATION_VERSION } from "./cancellation"
import type { DepositCheck, DepositCheckReason } from "./deposit-verification"
import { checkTransition, type OrderToMove } from "./order-state-machine"

/** The declaration as the request carried it, before it is judged. */
export interface DeclarationInput {
  readonly accepted: boolean
  readonly textVersion: string
}

/**
 * Only a ticked box with the current text counts (FR-002, FR-031). Anything else is no declaration:
 * an unticked box, an older or unknown version, or none at all.
 */
export function isDeclared(
  declaration: DeclarationInput | undefined
): declaration is DeclarationInput {
  return (
    declaration?.accepted === true &&
    declaration.textVersion === DECLARATION_VERSION
  )
}

/** A check that only waits for a read to catch up: the fund alone may still pass it. */
const CATCHING_UP: readonly DepositCheckReason[] = [
  "NOT_INDEXED",
  "UNREADABLE",
  "DEPOSITS_TRUNCATED",
]

/**
 * Whether a confirmed fund whose deposit has not moved the order yet may still give custody (FR-004,
 * FR-008): not judged yet, passed but not moved, or pending on a read that lags. Then a cancellation
 * waits (`TRANSACTION_IN_FLIGHT`), as a sent fund does. A failed check, or a balance short of the
 * order amount (a partial deposit), never gives custody: the cancellation goes on and returns it.
 */
export function mayStillGiveCustody(check: DepositCheck | null): boolean {
  if (check === null || check.result === "pass") return true
  return check.result === "pending" && CATCHING_UP.includes(check.reason)
}

/** A confirmed payment notice whose `OrderTransition` does not exist yet, as stored. */
export interface PendingNotice {
  readonly signerRole: "BUYER" | "SELLER" | "ARBITER" | "PLATFORM"
  /** When the app sent it; null when adopted from the chain. */
  readonly submittedAt: Date | null
  readonly ledgerSeq: number | null
}

/**
 * Whether a confirmed notice with no move yet may still move the order to `PAYMENT_MARKED` (FR-010):
 * then a settlement waits for it (`TRANSACTION_IN_FLIGHT`). It is judged as `applyStepEffect` judges
 * it, with what is stored, as if no settlement were accepted. Refused for good, it never blocks:
 * - it landed in a ledger before the one where custody began (`custodyLedgerSeq`);
 * - it was not signed by the buyer;
 * - it was sent at or after the payment deadline (`submittedAt`, or `now` for an adopted one, as
 *   `applyStepEffect` does, so once the deadline passed it stays refused).
 * A notice in custody's own ledger is placed by the network's order, which is not stored: it counts
 * as one that may still move.
 */
export function mayNoticeStillMove(
  order: OrderToMove,
  notice: PendingNotice,
  custodyLedgerSeq: number | null,
  now: Date
): boolean {
  if (
    notice.ledgerSeq !== null &&
    custodyLedgerSeq !== null &&
    notice.ledgerSeq < custodyLedgerSeq
  ) {
    return false
  }
  if (notice.signerRole !== "BUYER") return false
  const rule = checkTransition(
    { ...order, settlementIntent: null },
    {
      action: "PAYMENT_NOTICE",
      actor: { role: "buyer", userId: order.buyerId },
      at: notice.submittedAt ?? now,
      hasDeclaration: false,
    }
  )
  return "to" in rule
}

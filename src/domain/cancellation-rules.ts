import { DECLARATION_VERSION } from "./cancellation"
import type { DepositCheck, DepositCheckReason } from "./deposit-verification"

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

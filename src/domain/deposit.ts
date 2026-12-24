import type { OrderState } from "./order"

export const DEPOSIT_STEPS = ["DEPLOY", "FUND", "VERIFY", "WAIT"] as const
export type DepositStep = (typeof DEPOSIT_STEPS)[number]

export interface DepositOrder {
  readonly state: OrderState
  readonly depositDeadlineAt: Date
  readonly settlementIntent: string | null
}

export interface DepositTransaction {
  readonly action: string
  readonly status: string
}

/**
 * The next step of the seller (data-model "Deposit steps"): rows top-down, the first match wins.
 * Null when there is nothing to do.
 */
export function nextDepositStep(
  order: DepositOrder,
  hasEscrow: boolean,
  transactions: readonly DepositTransaction[],
  now: Date
): DepositStep | null {
  const has = (action: string, status: string) =>
    transactions.some((tx) => tx.action === action && tx.status === status)

  if (order.state !== "CREATED") return null
  // Sent before the deadline counts when it is confirmed later (FR-023).
  if (transactions.some(({ status }) => status === "SUBMITTED")) return "WAIT"
  if (has("FUND", "CONFIRMED")) return "VERIFY"
  if (order.settlementIntent !== null) return null
  if (now.getTime() >= order.depositDeadlineAt.getTime()) return null
  if (!hasEscrow) {
    // The deploy landed and its escrow is being recorded: never a second deploy (FR-022).
    return has("DEPLOY", "CONFIRMED") ? "WAIT" : "DEPLOY"
  }
  return "FUND"
}

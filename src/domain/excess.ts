import { compareAmounts, subtractAmounts, sumAmounts } from "./money"
import type { MovementKind } from "./money-movements"
import type { OrderState } from "./order"
import type { DecimalAmount } from "@/types"

/** Smallest excess returned (OD-B22): each return costs the platform a network fee. */
export const MIN_EXCESS = "0.01" as DecimalAmount
/** A completed order is watched this long for late deposits (OD-B23). */
export const EXCESS_WATCH_DAYS = 7

const WATCH_MS = EXCESS_WATCH_DAYS * 24 * 3600_000
const ZERO = "0" as DecimalAmount

/**
 * What the escrow should still hold, from the money rows (data-model §3): Σ `DEPOSIT` − Σ payouts,
 * excess returns and fees. Never below zero: rows still being read cannot make a negative excess.
 */
export function excessFromRows(
  movements: readonly {
    readonly kind: MovementKind
    readonly amount: DecimalAmount
  }[]
): DecimalAmount {
  const sumOf = (isDeposit: boolean) =>
    sumAmounts(
      movements
        .filter(({ kind }) => (kind === "DEPOSIT") === isDeposit)
        .map(({ amount }) => amount)
    )
  return subtractAmounts(sumOf(true), sumOf(false)) ?? sumAmounts([ZERO])
}

/**
 * FR-017, FR-018, FR-020: an excess is returned only from a `COMPLETED` order, while it is watched
 * (up to and including `EXCESS_WATCH_DAYS` after it closed), and only from `MIN_EXCESS` up.
 */
export function shouldReturnExcess(
  excess: DecimalAmount,
  order: { readonly state: OrderState; readonly closedAt: Date | null },
  now: Date
): boolean {
  if (order.state !== "COMPLETED" || order.closedAt === null) return false
  if (now.getTime() - order.closedAt.getTime() > WATCH_MS) return false
  return compareAmounts(excess, MIN_EXCESS) >= 0
}

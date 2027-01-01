import { compareAmounts, subtractAmounts, sumAmounts } from "./money"
import type { MovementKind } from "./money-movements"
import type { OrderState } from "./order"
import type { ContractCall } from "./outside-action"
import type { DecimalAmount } from "@/types"

/** Smallest excess returned (OD-B22): each return costs the platform a network fee. */
export const MIN_EXCESS = "0.01" as DecimalAmount
/** A completed or cancelled order is watched this long for late deposits (OD-B23, OD-B26). */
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
 * FR-017, FR-018, FR-020, FR-041: an excess is returned only from a `COMPLETED` or `CANCELLED`
 * order (`OD-B26`), while it is watched (up to and including `EXCESS_WATCH_DAYS` after it closed),
 * and only from `MIN_EXCESS` up.
 */
export function shouldReturnExcess(
  excess: DecimalAmount,
  order: { readonly state: OrderState; readonly closedAt: Date | null },
  now: Date
): boolean {
  const isClosed = order.state === "COMPLETED" || order.state === "CANCELLED"
  if (!isClosed || order.closedAt === null) return false
  if (now.getTime() - order.closedAt.getTime() > WATCH_MS) return false
  return compareAmounts(excess, MIN_EXCESS) >= 0
}

/** What the platform asked Trustless Work to build for an excess return. */
export interface ExpectedExcessReturn {
  readonly contractId: string
  /** The settlement resolver (`disputeResolvers[1]`): signer and source. */
  readonly resolverAddress: string
  /** The order's frozen seller: the only address an excess ever goes to (FR-018). */
  readonly sellerAddress: string
  readonly amount: DecimalAmount
}

const UNIT_DIGITS = 7

/** A contract `i128` amount in stroops as an app amount; null when it is not one. */
function fromUnits(value: unknown): DecimalAmount | null {
  if (typeof value !== "bigint" || value < BigInt(0)) return null
  const digits = value.toString().padStart(UNIT_DIGITS + 1, "0")
  return `${digits.slice(0, -UNIT_DIGITS)}.${digits.slice(-UNIT_DIGITS)}` as DecimalAmount
}

/**
 * Checked before the platform signs (FR-017, FR-018): exactly
 * `withdraw_remaining_funds(dispute_resolver, trustless_work_address, distributions)` on the order's
 * escrow, sent by the resolver, with one distribution: the expected amount to the order's seller.
 * Measured on testnet: `distributions` decodes as `{ [address]: stroops }`.
 */
export function isExcessReturnInvocation(
  call: ContractCall | null,
  expected: ExpectedExcessReturn
): boolean {
  if (
    !call ||
    call.source !== expected.resolverAddress ||
    call.contractId !== expected.contractId ||
    call.functionName !== "withdraw_remaining_funds" ||
    call.args.length !== 3
  ) {
    return false
  }
  const [resolver, , distributions] = call.args
  if (
    resolver !== expected.resolverAddress ||
    typeof distributions !== "object" ||
    distributions === null ||
    Array.isArray(distributions)
  ) {
    return false
  }
  const entries = Object.entries(distributions)
  if (entries.length !== 1) return false
  const [[address, units]] = entries
  const amount = fromUnits(units)
  return (
    address === expected.sellerAddress &&
    amount !== null &&
    compareAmounts(amount, expected.amount) === 0
  )
}

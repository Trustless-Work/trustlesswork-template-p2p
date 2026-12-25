import { compareAmounts, sumAmounts } from "./money"
import type { MovementKind } from "./money-movements"
import type { DecimalAmount } from "@/types"

/** One `MoneyMovement` row of the order, as far as the result goes. */
export interface ResultRow {
  readonly kind: MovementKind
  readonly amount: DecimalAmount
  readonly txHash: string
}

export interface ResultTransaction {
  readonly action: string
  readonly txHash: string
}

/**
 * What a completed trade paid (contract §5), only from the money rows. The amounts are null while
 * the rows of the release are missing or do not add up to the order amount: never a figure that
 * the rows do not support.
 */
export interface TradeResult {
  readonly gross: DecimalAmount | null
  readonly protocolFee: DecimalAmount | null
  readonly platformFee: DecimalAmount | null
  readonly net: DecimalAmount | null
  /** What came back to the seller on top of the order (OD-B17); 0 while nothing did. */
  readonly excessReturned: DecimalAmount
  readonly transactions: readonly ResultTransaction[]
}

/** Every amount with the 7 decimals of the asset, exact (TW-API-6). */
const sumOf = (rows: readonly ResultRow[]): DecimalAmount =>
  sumAmounts(rows.map(({ amount }) => amount))

interface Amounts {
  readonly gross: DecimalAmount
  readonly protocolFee: DecimalAmount
  readonly platformFee: DecimalAmount
  readonly net: DecimalAmount
}

/** The payout to the buyer and both fees of one release, or null when they do not hold. */
function releaseAmounts(
  orderAmount: DecimalAmount,
  release: readonly ResultRow[]
): Amounts | null {
  const of = (kind: MovementKind) => release.filter((row) => row.kind === kind)
  const protocol = of("PROTOCOL_FEE")
  const platform = of("PLATFORM_FEE")
  // A fee of 0 has no row (`movementsOf`); two rows of one fee are not a release of this app.
  if (protocol.length > 1 || platform.length > 1) return null

  const net = sumOf(of("PAYOUT_TO_BUYER"))
  const protocolFee = sumOf(protocol)
  const platformFee = sumOf(platform)
  const gross = sumAmounts([net, protocolFee, platformFee])
  return compareAmounts(gross, orderAmount) === 0
    ? { gross, protocolFee, platformFee, net }
    : null
}

/**
 * The result of a completed order from its rows. The release is the one transaction that paid
 * the buyer; its proof and the excess returns are listed even when they were done outside the
 * app and have no transaction of ours.
 */
export function tradeResultOf(
  orderAmount: DecimalAmount,
  rows: readonly ResultRow[],
  confirmed: readonly ResultTransaction[]
): TradeResult {
  const releaseHashes = [
    ...new Set(
      rows
        .filter(({ kind }) => kind === "PAYOUT_TO_BUYER")
        .map(({ txHash }) => txHash)
    ),
  ]
  const [releaseHash] = releaseHashes
  const amounts =
    releaseHashes.length === 1
      ? releaseAmounts(
          orderAmount,
          rows.filter(({ txHash }) => txHash === releaseHash)
        )
      : null
  const excess = rows.filter(({ kind }) => kind === "EXCESS_TO_SELLER")

  const transactions = [...confirmed]
  const add = (action: string, txHash: string) => {
    if (!transactions.some((known) => known.txHash === txHash)) {
      transactions.push({ action, txHash })
    }
  }
  if (releaseHash && releaseHashes.length === 1) {
    add("APPROVE_AND_RELEASE", releaseHash)
  }
  for (const { txHash } of excess) add("WITHDRAW_EXCESS", txHash)

  return {
    gross: amounts?.gross ?? null,
    protocolFee: amounts?.protocolFee ?? null,
    platformFee: amounts?.platformFee ?? null,
    net: amounts?.net ?? null,
    excessReturned: sumOf(excess),
    transactions,
  }
}

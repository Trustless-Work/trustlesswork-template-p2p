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
 * What a completed trade paid (contract §5), or what a cancelled one returned to the seller (F-06
 * contract §4), only from the money rows. The amounts are null while the rows of the release or
 * the return are missing or do not add up: never a figure that the rows do not support.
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

/** The confirmed transactions, then each one the rows prove and the app did not send, once. */
function withProven(
  confirmed: readonly ResultTransaction[],
  proven: readonly ResultTransaction[]
): ResultTransaction[] {
  const transactions = [...confirmed]
  for (const { action, txHash } of proven) {
    if (!transactions.some((known) => known.txHash === txHash)) {
      transactions.push({ action, txHash })
    }
  }
  return transactions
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

  const transactions = withProven(confirmed, [
    ...(releaseHash && releaseHashes.length === 1
      ? [{ action: "APPROVE_AND_RELEASE", txHash: releaseHash }]
      : []),
    ...excess.map(({ txHash }) => ({ action: "WITHDRAW_EXCESS", txHash })),
  ])

  return {
    gross: amounts?.gross ?? null,
    protocolFee: amounts?.protocolFee ?? null,
    platformFee: amounts?.platformFee ?? null,
    net: amounts?.net ?? null,
    excessReturned: sumOf(excess),
    transactions,
  }
}

const NOTHING = "0" as DecimalAmount
const RETURN_KINDS: readonly MovementKind[] = [
  "RETURN_TO_SELLER",
  "PROTOCOL_FEE",
  "PLATFORM_FEE",
]

/**
 * What left the escrow for the seller in one return, or null when its rows are not one: exactly one
 * return to the seller above 0, at most one row of each fee, and nothing else in that transaction.
 */
function returnAmounts(rows: readonly ResultRow[]): Amounts | null {
  const of = (kind: MovementKind) => rows.filter((row) => row.kind === kind)
  const [returned, ...more] = of("RETURN_TO_SELLER")
  const protocol = of("PROTOCOL_FEE")
  const platform = of("PLATFORM_FEE")
  if (
    !returned ||
    more.length > 0 ||
    protocol.length > 1 ||
    platform.length > 1 ||
    rows.some(({ kind }) => !RETURN_KINDS.includes(kind)) ||
    compareAmounts(returned.amount, NOTHING) <= 0
  ) {
    return null
  }
  const net = sumOf([returned])
  const protocolFee = sumOf(protocol)
  const platformFee = sumOf(platform)
  return {
    gross: sumAmounts([net, protocolFee, platformFee]),
    protocolFee,
    platformFee,
    net,
  }
}

/**
 * The result of a cancelled order (contract §4), in the shape of a completed one, from its rows. The
 * return is the one transaction that moved the order to `CANCELLED` (`returnHash`, null when it
 * moved with no return): `gross` is what left the escrow, `net` what the seller received. A later
 * return on the closed order (a resolve or a withdraw of funds that arrived after, OD-B26) is never
 * the cancellation's: it counts in `excessReturned`, net of its fees, like a completed order's.
 */
export function cancelResultOf(
  returnHash: string | null,
  rows: readonly ResultRow[],
  confirmed: readonly ResultTransaction[]
): TradeResult {
  const amounts =
    returnHash === null
      ? null
      : returnAmounts(rows.filter(({ txHash }) => txHash === returnHash))
  const late = rows.filter(
    ({ kind, txHash }) =>
      (kind === "RETURN_TO_SELLER" && txHash !== returnHash) ||
      kind === "EXCESS_TO_SELLER"
  )

  return {
    gross: amounts?.gross ?? null,
    protocolFee: amounts?.protocolFee ?? null,
    platformFee: amounts?.platformFee ?? null,
    net: amounts?.net ?? null,
    excessReturned: sumOf(late),
    transactions: withProven(confirmed, [
      ...(amounts && returnHash !== null
        ? [{ action: "RESOLVE_DISPUTE", txHash: returnHash }]
        : []),
      ...late.map(({ kind, txHash }) => ({
        action:
          kind === "EXCESS_TO_SELLER" ? "WITHDRAW_EXCESS" : "RESOLVE_DISPUTE",
        txHash,
      })),
    ]),
  }
}

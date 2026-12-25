import {
  calculateSettlement,
  compareAmounts,
  type FeePercents,
  sumAmounts,
} from "./money"
import {
  type DecimalAmount,
  isDecimalAmount,
  isStellarAccountAddress,
  isStellarContractAddress,
} from "@/types"

/** `MoneyMovementKind` of the schema (data-model §5). */
export type MovementKind =
  | "DEPOSIT"
  | "PAYOUT_TO_BUYER"
  | "RETURN_TO_SELLER"
  | "EXCESS_TO_SELLER"
  | "PROTOCOL_FEE"
  | "PLATFORM_FEE"

/** The escrow actions that move money out of the escrow; only they read effects (FR-016, FR-029). */
export const PAYOUT_ACTIONS = [
  "APPROVE_AND_RELEASE",
  "RESOLVE_DISPUTE",
  "WITHDRAW_EXCESS",
] as const
export type PayoutAction = (typeof PAYOUT_ACTIONS)[number]

export function isPayoutAction(action: string): action is PayoutAction {
  return (PAYOUT_ACTIONS as readonly string[]).includes(action)
}

export interface Movement {
  readonly kind: MovementKind
  readonly amount: DecimalAmount
  readonly toAddress: string
}

/** A Horizon effect, as far as money goes (research §3). */
export interface Effect {
  readonly type: string
  readonly account?: string
  readonly amount?: string
  readonly asset_code?: string
  readonly asset_issuer?: string
}

export interface PayoutContext {
  readonly action: PayoutAction
  readonly asset: { readonly code: string; readonly issuer: string }
  readonly buyerAddress: string
  readonly sellerAddress: string
  /** The platform wallet of today's settings; null without them. */
  readonly platformAddress: string | null
  readonly fees: FeePercents
  /** The order's amount: exactly what a release pays out, gross (TW-LC-5, FR-015). */
  readonly orderAmount: DecimalAmount
}

export type PayoutResult =
  { readonly movements: readonly Movement[] } | { readonly mismatch: string }

/**
 * What a `MoneyMovement` row can hold (data-model §5): `amount` DECIMAL(20,7) with
 * CHECK (amount > 0), addresses VARCHAR(56). A row outside them fails its whole DB transaction
 * (`skipDuplicates` skips only unique-key conflicts), so it is never built.
 */
function storableSum(
  amounts: readonly DecimalAmount[]
): DecimalAmount | "ZERO" | "OUT_OF_RANGE" {
  let sum: DecimalAmount
  try {
    // Above 13 integer digits it throws: as DECIMAL(20,7), it could not be stored.
    sum = sumAmounts(amounts)
  } catch (error) {
    if (error instanceof RangeError) return "OUT_OF_RANGE"
    throw error
  }
  return compareAmounts(sum, "0" as DecimalAmount) > 0 ? sum : "ZERO"
}

const isStored = (sum: ReturnType<typeof storableSum>): sum is DecimalAmount =>
  sum !== "ZERO" && sum !== "OUT_OF_RANGE"

function isAddress(value: string | undefined): value is string {
  return isStellarAccountAddress(value) || isStellarContractAddress(value)
}

/**
 * Credits in the order's asset, summed per recipient. Other assets are ignored (FR-028), and so
 * is a credit of 0: it moves nothing and could not be stored.
 */
function creditsOf(
  effects: readonly Effect[],
  asset: PayoutContext["asset"]
): Map<string, DecimalAmount> | string {
  const amounts = new Map<string, DecimalAmount[]>()
  for (const effect of effects) {
    if (
      effect.type !== "account_credited" ||
      effect.asset_code !== asset.code ||
      effect.asset_issuer !== asset.issuer
    ) {
      continue
    }
    const { account, amount } = effect
    if (!isAddress(account) || !amount || !isDecimalAmount(amount)) {
      return "MALFORMED_CREDIT"
    }
    if (compareAmounts(amount, "0" as DecimalAmount) === 0) continue
    amounts.set(account, [...(amounts.get(account) ?? []), amount])
  }
  const sums = new Map<string, DecimalAmount>()
  for (const [account, list] of amounts) {
    const sum = storableSum(list)
    if (!isStored(sum)) return "MALFORMED_CREDIT"
    sums.set(account, sum)
  }
  return sums
}

const isZero = (amount: DecimalAmount) =>
  compareAmounts(amount, "0" as DecimalAmount) === 0

/**
 * The money rows of a confirmed payout, from its Horizon effects (research §3, FR-015, FR-017).
 * The gross is what left the escrow in the order's asset; both fees must be what
 * `calculateSettlement` gives for it, to the stroop (then the parties got its net), and a release's
 * gross is the order's amount. Buyer → `PAYOUT_TO_BUYER`; seller →
 * `EXCESS_TO_SELLER` on a withdraw or next to a buyer payout, else `RETURN_TO_SELLER`; platform
 * wallet → `PLATFORM_FEE`; the one other recipient of exactly the protocol fee → `PROTOCOL_FEE`.
 * Anything else is a mismatch, and then no row is right.
 */
export function movementsOf(
  effects: readonly Effect[],
  context: PayoutContext
): PayoutResult {
  const credits = creditsOf(effects, context.asset)
  if (typeof credits === "string") return { mismatch: credits }
  if (credits.size === 0) return { mismatch: "NO_CREDITS" }

  const gross = storableSum([...credits.values()])
  if (!isStored(gross)) return { mismatch: "MALFORMED_CREDIT" }
  const expected = calculateSettlement(gross, context.fees)
  const { buyerAddress, sellerAddress, platformAddress, action } = context
  const allowed: Record<PayoutAction, readonly string[]> = {
    APPROVE_AND_RELEASE: [buyerAddress],
    WITHDRAW_EXCESS: [sellerAddress],
    RESOLVE_DISPUTE: [buyerAddress, sellerAddress],
  }

  const movements: Movement[] = []
  for (const [toAddress, amount] of credits) {
    if (allowed[action].includes(toAddress)) {
      const kind =
        toAddress === buyerAddress
          ? "PAYOUT_TO_BUYER"
          : action === "WITHDRAW_EXCESS" || credits.has(buyerAddress)
            ? "EXCESS_TO_SELLER"
            : "RETURN_TO_SELLER"
      movements.push({ kind, amount, toAddress })
    } else if (toAddress === platformAddress) {
      if (compareAmounts(amount, expected.platformFee) !== 0) {
        return { mismatch: "PLATFORM_FEE" }
      }
      movements.push({ kind: "PLATFORM_FEE", amount, toAddress })
    } else if (
      !movements.some(({ kind }) => kind === "PROTOCOL_FEE") &&
      compareAmounts(amount, expected.protocolFee) === 0
    ) {
      movements.push({ kind: "PROTOCOL_FEE", amount, toAddress })
    } else {
      return { mismatch: "UNKNOWN_RECIPIENT" }
    }
  }

  const kinds = new Set(movements.map(({ kind }) => kind))
  if (!isZero(expected.platformFee) && !kinds.has("PLATFORM_FEE")) {
    return { mismatch: "PLATFORM_FEE" }
  }
  if (!isZero(expected.protocolFee) && !kinds.has("PROTOCOL_FEE")) {
    return { mismatch: "PROTOCOL_FEE" }
  }
  // A release pays the configured amount; any excess stays for `withdraw-remaining-funds`.
  if (
    context.action === "APPROVE_AND_RELEASE" &&
    compareAmounts(gross, context.orderAmount) !== 0
  ) {
    return { mismatch: "GROSS" }
  }
  // The gross is the sum of the credits: with both fees exact, the parties got the net.
  return { movements }
}

/** One entry of the Trustless Work deposits trail (TW-API-8), newest first. */
export interface TrailEntry {
  readonly fromAddress: string
  readonly amount: string
  readonly txHash: string
  readonly ledgerSeq: number
  readonly ledgerClosedAt: string
  readonly assetInfo: { readonly contractId: string }
}

export interface LeftOutDeposit {
  readonly txHash: string
  readonly reason:
    "MALFORMED_AMOUNT" | "NOT_AN_ADDRESS" | "NO_DATE" | "OUT_OF_RANGE"
}

export interface DepositRows {
  readonly rows: DepositRow[]
  /** Entries of the order's asset that no row can hold. */
  readonly leftOut: LeftOutDeposit[]
}

export interface DepositRow {
  readonly kind: "DEPOSIT"
  readonly amount: DecimalAmount
  readonly fromAddress: string
  readonly txHash: string
  readonly ledgerSeq: number
  readonly occurredAt: Date
}

/**
 * The entries whose transactions were read whole. The trail is newest first and the entries of one
 * transaction share its ledger, so when pages are left unread only the last ledger read can be cut
 * in two: it is left out, for a later full read to record. A row is written once
 * per escrow, transaction and kind (`skipDuplicates` on the table's unique key), so a partial sum
 * would stay wrong for good.
 */
export function wholeTransactions<T extends { readonly ledgerSeq: number }>(
  entries: readonly T[],
  hasUnreadPages: boolean
): readonly T[] {
  const cut = entries.at(-1)?.ledgerSeq
  return hasUnreadPages && cut !== undefined
    ? entries.filter(({ ledgerSeq }) => ledgerSeq !== cut)
    : entries
}

/**
 * `DEPOSIT` rows from the trail (research §3, FR-015, FR-028): only the order's asset contract, any
 * sender, summed per transaction. When one transaction has several depositors the row names the
 * first by address, so every read writes the same row.
 *
 * No row it builds can fail its DB transaction (data-model §3): anyone can deposit, so an entry must
 * never block custody. Other tokens and sums of 0 (a transfer of 0 is valid on Stellar) move nothing
 * of the order and are left out quietly. Entries of the order's asset that cannot be stored are
 * left out too, and returned in `leftOut` for the caller to log: they are never lost in silence.
 */
export function depositRowsOf(
  trail: readonly TrailEntry[],
  assetContractId: string
): DepositRows {
  const leftOut: LeftOutDeposit[] = []
  const byTx = new Map<string, { entry: TrailEntry; amount: DecimalAmount }[]>()
  for (const entry of trail) {
    const { amount, txHash } = entry
    if (entry.assetInfo.contractId !== assetContractId) continue
    if (!isDecimalAmount(amount)) {
      leftOut.push({ txHash, reason: "MALFORMED_AMOUNT" })
      continue
    }
    const reason = !isAddress(entry.fromAddress)
      ? "NOT_AN_ADDRESS"
      : Number.isNaN(Date.parse(entry.ledgerClosedAt))
        ? "NO_DATE"
        : null
    if (reason !== null) {
      leftOut.push({ txHash, reason })
      continue
    }
    byTx.set(txHash, [...(byTx.get(txHash) ?? []), { entry, amount }])
  }

  const rows = [...byTx].flatMap(([txHash, parts]): DepositRow[] => {
    const [first] = parts
      .map(({ entry }) => entry)
      .sort((a, b) => a.fromAddress.localeCompare(b.fromAddress))
    const amount = storableSum(parts.map(({ amount }) => amount))
    if (!first || amount === "ZERO") return []
    if (amount === "OUT_OF_RANGE") {
      leftOut.push({ txHash, reason: "OUT_OF_RANGE" })
      return []
    }
    return [
      {
        kind: "DEPOSIT",
        amount,
        fromAddress: first.fromAddress,
        txHash,
        ledgerSeq: first.ledgerSeq,
        occurredAt: new Date(first.ledgerClosedAt),
      },
    ]
  })
  return { rows, leftOut }
}

/**
 * #57 T027 (FR-018, SC-005): a settled order's ledger balances when what came in (`DEPOSIT`) equals
 * what went out (every other kind). Only the order's asset has rows, so a foreign token never
 * unbalances it. The caller checks it only with a whole trail and an on-chain balance of 0.
 */
export function isBalanced(
  rows: readonly {
    readonly kind: MovementKind
    readonly amount: DecimalAmount
  }[]
): boolean {
  const amountsOf = (isDeposit: boolean) =>
    rows
      .filter(({ kind }) => (kind === "DEPOSIT") === isDeposit)
      .map(({ amount }) => amount)
  return (
    compareAmounts(
      sumAmounts(amountsOf(true)),
      sumAmounts(amountsOf(false))
    ) === 0
  )
}

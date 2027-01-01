import { TRUSTLESS_WORK_FEE_ADDRESS } from "./escrow-config"
import { MIN_EXCESS } from "./excess"
import { compareAmounts } from "./money"
import type { OrderState } from "./order"
import type { ContractCall } from "./outside-action"
import type { DecimalAmount } from "@/types"

/**
 * Why the platform wallet disputes an escrow (F-06): to return the funds of a cancellation, which
 * never shows `IN_DISPUTE` (OD-T04), or because the seller did not confirm in time (BR-12).
 */
export type DisputeKind = "CANCELLATION" | "CONFIRMATION_TIMEOUT"

/** The `reason` of the platform's dispute: `CANCELLATION <orderId>` (FR-013, FR-026). */
export function disputeReason(kind: DisputeKind, orderId: string): string {
  return `${kind} ${orderId}`
}

/** What the platform asked Trustless Work to build for its dispute. */
export interface ExpectedPlatformDispute {
  readonly contractId: string
  /** The platform wallet: signer, source and argument 0. */
  readonly platformAddress: string
  readonly reason: string
}

/** What the platform asked Trustless Work to build for a cancellation's return. */
export interface ExpectedResolveToSeller {
  readonly contractId: string
  /** The settlement resolver (`disputeResolvers[1]`, OD-T04): signer, source and argument 0. */
  readonly resolverAddress: string
  /** The order's frozen seller, from the database: the only address a return goes to (BR-03). */
  readonly sellerAddress: string
  /** The balance just read from the chain (FR-015). */
  readonly amount: DecimalAmount
}

const UNIT_DIGITS = 7

/** A contract `i128` amount in stroops as an app amount; null when it is not one. */
function fromUnits(value: unknown): DecimalAmount | null {
  if (typeof value !== "bigint" || value < BigInt(0)) return null
  const digits = value.toString().padStart(UNIT_DIGITS + 1, "0")
  return `${digits.slice(0, -UNIT_DIGITS)}.${digits.slice(-UNIT_DIGITS)}` as DecimalAmount
}

/** The arguments of exactly `functionName` on `contractId`, sent by `source`; null otherwise. */
function argsOf(
  call: ContractCall | null,
  contractId: string,
  functionName: string,
  source: string
): readonly unknown[] | null {
  if (
    !call ||
    call.source !== source ||
    call.contractId !== contractId ||
    call.functionName !== functionName
  ) {
    return null
  }
  return call.args
}

/**
 * Checked before the platform wallet signs (FR-014): exactly `dispute_escrow(platform, reason)` on
 * the order's escrow, sent by the platform wallet. Measured on testnet (research §2).
 */
export function isPlatformDisputeInvocation(
  call: ContractCall | null,
  expected: ExpectedPlatformDispute
): boolean {
  const args = argsOf(
    call,
    expected.contractId,
    "dispute_escrow",
    expected.platformAddress
  )
  if (!args || args.length !== 2) return false
  const [signer, reason] = args
  return signer === expected.platformAddress && reason === expected.reason
}

/**
 * Checked before the settlement resolver signs (FR-014, SC-005): exactly
 * `resolve_dispute(resolver, TRUSTLESS_WORK_FEE_ADDRESS, { seller: balance })` on the order's
 * escrow, sent by the resolver, with one entry: the whole balance to the order's seller. Measured on
 * testnet: the distributions decode as `{ [address]: stroops }` (research §2).
 */
export function isResolveToSellerInvocation(
  call: ContractCall | null,
  expected: ExpectedResolveToSeller
): boolean {
  const args = argsOf(
    call,
    expected.contractId,
    "resolve_dispute",
    expected.resolverAddress
  )
  if (!args || args.length !== 3) return false
  const [resolver, feeAddress, distributions] = args
  if (
    resolver !== expected.resolverAddress ||
    feeAddress !== TRUSTLESS_WORK_FEE_ADDRESS ||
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

/** What the chain reads for the order's escrow, this visit (`OD-T11`: never the read-model). */
export interface SettlementChain {
  readonly balance: DecimalAmount
  readonly isDisputed: boolean
  readonly isResolved: boolean
  readonly isReleased: boolean
  /** A party's dispute landed in a ledger before the intent was accepted (FR-020). */
  readonly isPartyDisputeBeforeIntent: boolean
}

/** Everything the next settlement step depends on, from the rows and the chain. */
export interface SettlementFacts {
  readonly state: OrderState
  readonly isHeld: boolean
  /** A transaction of the order is `SUBMITTED`: only the network ends it. */
  readonly hasSubmitted: boolean
  /** A `DEPLOY` or `FUND` build still alive (`expiresAt` ahead): the seller could still send it. */
  readonly hasLiveDepositBuild: boolean
  /** Our `RESOLVE_DISPUTE` is `CONFIRMED` and the order has not moved with it yet. */
  readonly hasConfirmedResolve: boolean
  /** Null when the order has no escrow: nothing was ever deposited. */
  readonly chain: SettlementChain | null
}

/**
 * - `wait`: nothing now (held, a transaction in flight, a release won, resolved outside the app).
 * - `wait_builds`: a deposit prepared in `CREATED` can still land (FR-006).
 * - `move`: apply the confirmed resolve's effect (FR-018).
 * - `cancel_without_return`: `CANCELLED` with no on-chain step: no escrow, or below 0.01 (`OD-B26`).
 * - `party_dispute_wins`: reconcile first; the intent is dropped (FR-020).
 * - `dispute`: the platform wallet disputes (FR-013).
 * - `resolve`: the resolver returns the balance to the seller (FR-013, FR-016).
 */
export type SettlementStep =
  | "wait"
  | "wait_builds"
  | "move"
  | "cancel_without_return"
  | "unexpected_balance"
  | "resolved_elsewhere"
  | "party_dispute_wins"
  | "dispute"
  | "resolve"

/**
 * The one next step of a settlement (plan #77 steps 1–7), derived again on every visit from the
 * rows and the chain, so a crash at any point resumes without repeating a landed step (FR-017).
 * Only an order still in `CREATED` may end without a return: from `IN_CUSTODY` a deposit was
 * verified, so no escrow or a balance below `MIN_EXCESS` there is a wrong read or money that left
 * another way (`unexpected_balance`). A chain resolved without our confirmed resolve is
 * `resolved_elsewhere`. Neither moves the order nor signs: #77 alerts once and waits.
 */
export function nextSettlementStep(facts: SettlementFacts): SettlementStep {
  if (facts.isHeld || facts.hasSubmitted) return "wait"
  if (facts.state === "CREATED" && facts.hasLiveDepositBuild) {
    return "wait_builds"
  }
  if (facts.hasConfirmedResolve) return "move"
  const { chain } = facts
  const endsWithoutReturn =
    facts.state === "CREATED" ? "cancel_without_return" : "unexpected_balance"
  if (!chain) return endsWithoutReturn
  // A release won the race: reconciliation adopts it.
  if (chain.isReleased) return "wait"
  if (chain.isResolved) return "resolved_elsewhere"
  if (chain.isPartyDisputeBeforeIntent) return "party_dispute_wins"
  if (compareAmounts(chain.balance, MIN_EXCESS) < 0) return endsWithoutReturn
  return chain.isDisputed ? "resolve" : "dispute"
}

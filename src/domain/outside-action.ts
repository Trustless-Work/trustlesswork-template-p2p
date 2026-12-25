import {
  type EscrowPlatformWallets,
  MILESTONE_STATUS_PAID,
} from "./escrow-config"
import { isPayoutAction } from "./money-movements"
import {
  checkTransition,
  type EscrowStep,
  type OrderAction,
  type OrderActor,
  type OrderToMove,
} from "./order-state-machine"

/**
 * What an on-chain event did to an order's escrow, as reconciliation names it (research §7). The
 * event kinds of Trustless Work map to these in #56.
 */
export type OutsideEffect =
  /** A deposit or transfer of any token. */
  | "DEPOSIT"
  | "TTL_EXTENSION"
  /** A milestone approval alone: no transition (TW-LC-2). */
  | "APPROVAL"
  | "MARK_PAID"
  | "DISPUTE"
  | "APPROVE_AND_RELEASE"
  | "RESOLVE_DISPUTE"
  | "WITHDRAW_EXCESS"
  /** `updated` or `milestones_managed`, confirmed from the events read (BR-07). */
  | "ESCROW_CHANGED"

/** Who signed it, from the frozen addresses of the order and the platform wallets. */
export type SignerRole =
  | "buyer"
  | "seller"
  | "arbiter"
  | "platform"
  | "settlementResolver"
  | "admin"
  | "stranger"

/** `data-model.md` §Alert codes. */
export type IntegrityAlertCode =
  | "OUTSIDE_ACTION_NOT_ALLOWED"
  | "OUTSIDE_ACTION_UNVERIFIED"
  | "PLATFORM_KEY_OUTSIDE_APP"
  | "ESCROW_CHANGED"
  | "MONEY_MISMATCH"

export type SkipReason =
  /** Anyone can deposit, send any token or extend the TTL: never an alert. */
  | "ANYONE_CAN"
  | "APPROVAL_ALONE"
  /** Holds no role in the order: logged `reconcile.foreign_actor`, never an alert. */
  | "FOREIGN_ACTOR"

/** The steps a chain verifier exists for. Only these can be accepted. */
export type VerifiedStep = Extract<
  EscrowStep,
  "MARK_PAID" | "APPROVE_AND_RELEASE" | "DISPUTE"
>

/**
 * F-13 verifies a party's dispute (the escrow reads disputed). F-05 adds its steps: the buyer's
 * notice and the seller's release, each proven by its own landed transaction (FR-033).
 */
export const F13_VERIFIED_STEPS: ReadonlySet<VerifiedStep> = new Set([
  "DISPUTE",
  "MARK_PAID",
  "APPROVE_AND_RELEASE",
])

export type OutsideVerdict =
  | { readonly accept: OrderAction }
  | { readonly skip: SkipReason }
  | { readonly alert: IntegrityAlertCode; readonly hold: boolean }

export interface OutsideAction {
  readonly effect: OutsideEffect
  readonly signerAddress: string
  readonly order: OrderToMove & {
    readonly buyerAddress: string
    readonly sellerAddress: string
  }
  /** Null without the escrow settings: then nobody but the parties holds a role. */
  readonly wallets: EscrowPlatformWallets | null
  /** Ledger close time: the moment the signer acted. */
  readonly at: Date
  readonly verifiers: ReadonlySet<VerifiedStep>
}

const PLATFORM_KEYS: readonly SignerRole[] = [
  "platform",
  "settlementResolver",
  "admin",
]

export function signerRoleOf(
  address: string,
  order: Pick<OutsideAction["order"], "buyerAddress" | "sellerAddress">,
  wallets: EscrowPlatformWallets | null
): SignerRole {
  if (address === order.buyerAddress) return "buyer"
  if (address === order.sellerAddress) return "seller"
  if (!wallets) return "stranger"
  if (address === wallets.arbiter) return "arbiter"
  if (address === wallets.platform) return "platform"
  if (address === wallets.settlementResolver) return "settlementResolver"
  return address === wallets.admin ? "admin" : "stranger"
}

/**
 * `OD-B19`: a hold only when the escrow's money, roles or configuration moved in a way the order
 * cannot express. A buyer's signature moves no money and changes no role, so it never holds; the
 * seller holds only by releasing their own funds.
 */
export function holds(effect: OutsideEffect, signer: SignerRole): boolean {
  switch (signer) {
    case "buyer":
    case "stranger":
      return false
    case "seller":
      return effect === "APPROVE_AND_RELEASE"
    case "arbiter":
      return isPayoutAction(effect) || effect === "ESCROW_CHANGED"
    default:
      return true
  }
}

/** The order action a party's or the arbiter's step would be, if any. */
function actionOf(
  effect: OutsideEffect,
  signer: SignerRole
): { action: OrderAction; step: EscrowStep } | null {
  if (effect === "MARK_PAID" && signer === "buyer") {
    return { action: "PAYMENT_NOTICE", step: "MARK_PAID" }
  }
  if (effect === "APPROVE_AND_RELEASE" && signer === "seller") {
    return { action: "SELLER_CONFIRMATION", step: "APPROVE_AND_RELEASE" }
  }
  if (effect === "DISPUTE" && (signer === "buyer" || signer === "seller")) {
    return { action: "PARTY_DISPUTE", step: "DISPUTE" }
  }
  if (effect === "RESOLVE_DISPUTE" && signer === "arbiter") {
    // Which side it decides needs the distribution check of F-07; the state rule is the same.
    return { action: "ARBITER_FOR_BUYER", step: "RESOLVE_DISPUTE" }
  }
  return null
}

/** As `checkTransition` names the signer. Only parties and the arbiter reach it. */
function actorOf(
  signer: SignerRole,
  signerAddress: string,
  order: Pick<OrderToMove, "buyerId" | "sellerId">
): OrderActor {
  if (signer === "buyer") return { role: "buyer", userId: order.buyerId }
  if (signer === "seller") return { role: "seller", userId: order.sellerId }
  // The arbiter's wallet stands for them: it is never a party's id (OD-B06).
  return { role: "arbiter", userId: signerAddress }
}

/**
 * A party's or the arbiter's step: its verdict depends on the order's state and time, so it is
 * judged in ledger order, after every earlier step (FR-036). Everything else is judged alone.
 */
export function isOrderedStep(
  effect: OutsideEffect,
  signer: SignerRole
): boolean {
  return !PLATFORM_KEYS.includes(signer) && actionOf(effect, signer) !== null
}

const isVerified = (
  step: EscrowStep,
  verifiers: ReadonlySet<VerifiedStep>
): boolean => (verifiers as ReadonlySet<EscrowStep>).has(step)

/**
 * Accept, skip or alert for an on-chain action the app did not send (G-14, research §7). Pure: the
 * caller verifies an accepted step on the chain before adopting it. A stranger can cause neither an
 * alert nor a hold (FR-031).
 */
export function classifyOutsideAction({
  effect,
  signerAddress,
  order,
  wallets,
  at,
  verifiers,
}: OutsideAction): OutsideVerdict {
  if (effect === "DEPOSIT" || effect === "TTL_EXTENSION") {
    return { skip: "ANYONE_CAN" }
  }
  const signer = signerRoleOf(signerAddress, order, wallets)
  if (signer === "stranger") return { skip: "FOREIGN_ACTOR" }

  if (PLATFORM_KEYS.includes(signer)) {
    const alert =
      effect === "ESCROW_CHANGED"
        ? "ESCROW_CHANGED"
        : "PLATFORM_KEY_OUTSIDE_APP"
    return { alert, hold: true }
  }
  if (effect === "APPROVAL") return { skip: "APPROVAL_ALONE" }
  const hold = holds(effect, signer)
  if (effect === "ESCROW_CHANGED") return { alert: "ESCROW_CHANGED", hold }

  const candidate = actionOf(effect, signer)
  if (!candidate) return { alert: "OUTSIDE_ACTION_NOT_ALLOWED", hold }
  const result = checkTransition(order, {
    action: candidate.action,
    actor: actorOf(signer, signerAddress, order),
    at,
    hasDeclaration: false,
  })
  if ("problem" in result) return { alert: "OUTSIDE_ACTION_NOT_ALLOWED", hold }
  if (signer === "arbiter" || !isVerified(candidate.step, verifiers)) {
    return { alert: "OUTSIDE_ACTION_UNVERIFIED", hold }
  }
  return { accept: candidate.action }
}

/**
 * T043: a party's dispute is real when the escrow reads disputed on the chain, or resolved: a resolve
 * clears `isDisputed` (testnet read, PR #59), and only a disputed escrow can be resolved.
 */
export function isPartyDisputeVerified(
  onChain: {
    readonly dispute: {
      readonly isDisputed: boolean
      readonly resolved: boolean
    }
  },
  signer: SignerRole
): boolean {
  return (
    (signer === "buyer" || signer === "seller") &&
    (onChain.dispute.isDisputed || onChain.dispute.resolved)
  )
}

/** One contract call of a landed transaction, decoded from its envelope (`readInvocation`). */
export interface ContractCall {
  /** Who sent it: the operation's source, else the transaction's. */
  readonly source: string
  readonly contractId: string
  readonly functionName: string
  /** The arguments as plain values: addresses as strings, `u32` as numbers, maps as objects. */
  readonly args: readonly unknown[]
}

/** What the network applied: null `call` when it is not one contract call. */
export interface LandedCall {
  readonly successful: boolean
  readonly call: ContractCall | null
}

/** The order's escrow and the frozen addresses of its parties. */
export interface EscrowParties {
  readonly contractId: string
  readonly buyerAddress: string
  readonly sellerAddress: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The arguments of a successful call of `functionName` on the order's escrow, sent by `source`. */
function argsOf(
  { successful, call }: LandedCall,
  contractId: string,
  functionName: string,
  source: string
): readonly unknown[] | null {
  if (!successful || !call) return null
  const isThisCall =
    call.contractId === contractId &&
    call.functionName === functionName &&
    call.source === source
  return isThisCall ? call.args : null
}

/**
 * The buyer's notice (FR-009, FR-033): `change_milestone_status(updates, service_provider)` with
 * one update, milestone 0 → `payment_marked`, by the buyer. Its own transaction only: no state read,
 * because the status can change again later and the escrow can be disputed or released since.
 */
export function isMarkPaidInvocation(
  landed: LandedCall,
  escrow: EscrowParties
): boolean {
  const { contractId, buyerAddress } = escrow
  const args = argsOf(
    landed,
    contractId,
    "change_milestone_status",
    buyerAddress
  )
  if (!args || args.length !== 2) return false
  const [updates, serviceProvider] = args
  if (serviceProvider !== buyerAddress || !Array.isArray(updates)) return false
  const [update, ...more] = updates as unknown[]
  return (
    more.length === 0 &&
    isRecord(update) &&
    update.milestone_index === 0 &&
    update.new_status === MILESTONE_STATUS_PAID
  )
}

/**
 * The seller's release call: `approve_and_release_milestones(signer, trustless_work_address,
 * milestone_indexes)` with `[0]`, signed and sent by the seller.
 */
export function isReleaseInvocation(
  landed: LandedCall,
  escrow: EscrowParties
): boolean {
  const { contractId, sellerAddress } = escrow
  const args = argsOf(
    landed,
    contractId,
    "approve_and_release_milestones",
    sellerAddress
  )
  if (!args || args.length !== 3) return false
  const [signer, , indexes] = args
  return (
    signer === sellerAddress &&
    Array.isArray(indexes) &&
    indexes.length === 1 &&
    indexes[0] === 0
  )
}

/**
 * The escrow is released with the seller's approval (OD-T11). Both facts only ever become true, so
 * no later step can make this check fail (FR-014).
 */
export function isReleaseFinal(
  onChain: {
    readonly released: boolean
    readonly milestones: readonly {
      readonly approvals: { readonly approvedBy: readonly string[] }
    }[]
  },
  sellerAddress: string
): boolean {
  const [milestone] = onChain.milestones
  return (
    onChain.released &&
    milestone !== undefined &&
    milestone.approvals.approvedBy.includes(sellerAddress)
  )
}

/** A release done in a wallet (G-14): its own call, and the escrow released by the seller. */
export function isReleaseVerified(
  landed: LandedCall,
  onChain: Parameters<typeof isReleaseFinal>[0],
  escrow: EscrowParties
): boolean {
  return (
    isReleaseInvocation(landed, escrow) &&
    isReleaseFinal(onChain, escrow.sellerAddress)
  )
}

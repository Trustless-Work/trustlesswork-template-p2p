import {
  type Actor,
  ORDER_STATES,
  type OrderRole,
  type OrderState,
} from "./order"

/** Time limits of each waiting step (OD-B02). The one to pay is in the offer. */
export const DEPOSIT_WINDOW_MINUTES = 15
export const CONFIRMATION_WINDOW_MINUTES = 60

const MS_PER_MINUTE = 60_000

/** Why an order moves. Each one is also the reason that the history keeps. */
export const ORDER_ACTIONS = [
  "DEPOSIT_VERIFIED",
  "PAYMENT_NOTICE",
  "SELLER_CONFIRMATION",
  "BUYER_CANCELLATION",
  "SELLER_CANCELLATION",
  "DEPOSIT_TIMEOUT",
  "PAYMENT_TIMEOUT",
  "CONFIRMATION_TIMEOUT",
  "PARTY_DISPUTE",
  "ARBITER_FOR_BUYER",
  "ARBITER_FOR_SELLER",
] as const
export type OrderAction = (typeof ORDER_ACTIONS)[number]

/** The on-chain step that proves an action (escrow-integration.md §5). */
export type EscrowStep =
  "FUND" | "MARK_PAID" | "APPROVE_AND_RELEASE" | "DISPUTE" | "RESOLVE_DISPUTE"

interface ActionRule {
  readonly from: readonly OrderState[]
  readonly to: OrderState
  readonly by: readonly Actor[]
  readonly escrowStep: EscrowStep
  /** With respect to the deadline of the state the order is in. */
  readonly time?: "before deadline" | "after deadline"
  /** The states where `time` applies; every `from` state when absent. */
  readonly timeIn?: readonly OrderState[]
}

/** business-context.md §5 and domain-model.md §4. Nothing outside this table can happen. */
const RULES: Readonly<Record<OrderAction, ActionRule>> = {
  DEPOSIT_VERIFIED: {
    from: ["CREATED"],
    to: "IN_CUSTODY",
    by: ["seller"],
    escrowStep: "FUND",
    time: "before deadline",
  },
  PAYMENT_NOTICE: {
    from: ["IN_CUSTODY"],
    to: "PAYMENT_MARKED",
    by: ["buyer"],
    escrowStep: "MARK_PAID",
    time: "before deadline",
  },
  SELLER_CONFIRMATION: {
    from: ["PAYMENT_MARKED"],
    to: "COMPLETED",
    by: ["seller"],
    escrowStep: "APPROVE_AND_RELEASE",
    time: "before deadline",
  },
  // FR-028 (OD-T05): from the deadline on, the timeout decides, not a person.
  BUYER_CANCELLATION: {
    from: ["CREATED", "IN_CUSTODY"],
    to: "CANCELLED",
    by: ["buyer"],
    escrowStep: "RESOLVE_DISPUTE",
    time: "before deadline",
  },
  SELLER_CANCELLATION: {
    from: ["CREATED"],
    to: "CANCELLED",
    by: ["seller"],
    escrowStep: "RESOLVE_DISPUTE",
    time: "before deadline",
  },
  DEPOSIT_TIMEOUT: {
    from: ["CREATED"],
    to: "CANCELLED",
    by: ["platform"],
    escrowStep: "RESOLVE_DISPUTE",
    time: "after deadline",
  },
  PAYMENT_TIMEOUT: {
    from: ["IN_CUSTODY"],
    to: "CANCELLED",
    by: ["platform"],
    escrowStep: "RESOLVE_DISPUTE",
    time: "after deadline",
  },
  CONFIRMATION_TIMEOUT: {
    from: ["PAYMENT_MARKED"],
    to: "IN_DISPUTE",
    by: ["platform"],
    escrowStep: "DISPUTE",
    time: "after deadline",
  },
  // OD-B25: in custody, no dispute from the payment deadline on; after the notice, any time (BR-13).
  PARTY_DISPUTE: {
    from: ["IN_CUSTODY", "PAYMENT_MARKED"],
    to: "IN_DISPUTE",
    by: ["buyer", "seller"],
    escrowStep: "DISPUTE",
    time: "before deadline",
    timeIn: ["IN_CUSTODY"],
  },
  ARBITER_FOR_BUYER: {
    from: ["IN_DISPUTE"],
    to: "COMPLETED",
    by: ["arbiter"],
    escrowStep: "RESOLVE_DISPUTE",
  },
  ARBITER_FOR_SELLER: {
    from: ["IN_DISPUTE"],
    to: "CANCELLED",
    by: ["arbiter"],
    escrowStep: "RESOLVE_DISPUTE",
  },
}

export type OrderActor =
  | { readonly role: "platform" }
  | { readonly role: Exclude<Actor, "platform">; readonly userId: string }

export interface OrderDeadlines {
  readonly depositDeadlineAt: Date
  readonly paymentDeadlineAt: Date | null
  readonly confirmationDeadlineAt: Date | null
}

export interface OrderToMove extends OrderDeadlines {
  readonly state: OrderState
  readonly buyerId: string
  readonly sellerId: string
  /** The accepted cancellation that is still settling on-chain, if any. */
  readonly settlementIntent: OrderAction | null
  /** When it was accepted: a party's dispute sent before it still wins (FR-020). */
  readonly settlementIntentAt?: Date | null
}

export interface TransitionRequest {
  readonly action: OrderAction
  readonly actor: OrderActor
  /** When the actor acted, which can be before the network confirms it. */
  readonly at: Date
  /** The buyer declared that they have not sent any money (BR-10). */
  readonly hasDeclaration: boolean
}

export type TransitionProblem =
  | "TRANSITION_NOT_ALLOWED"
  | "ACTOR_NOT_ALLOWED"
  | "SETTLEMENT_PENDING"
  | "DEADLINE_PASSED"
  | "DEADLINE_NOT_REACHED"
  | "DECLARATION_MISSING"

type TransitionResult =
  { readonly to: OrderState } | { readonly problem: TransitionProblem }

export function canTransition(from: OrderState, to: OrderState): boolean {
  return Object.values(RULES).some(
    (rule) => rule.to === to && rule.from.includes(from)
  )
}

export function isFinalState(state: OrderState): boolean {
  return !ORDER_STATES.some((to) => canTransition(state, to))
}

/**
 * What proves the action. Not required to cancel before custody: usually there is no deposit to
 * return.
 */
export function escrowStepOf(
  action: OrderAction,
  from: OrderState
): { readonly step: EscrowStep; readonly isRequired: boolean } {
  const { escrowStep, to } = RULES[action]
  const isCancelledBeforeCustody = from === "CREATED" && to === "CANCELLED"
  return { step: escrowStep, isRequired: !isCancelledBeforeCustody }
}

export function roleIn(
  { buyerId, sellerId }: Pick<OrderToMove, "buyerId" | "sellerId">,
  userId: string
): OrderRole | null {
  if (userId === buyerId) return "buyer"
  return userId === sellerId ? "seller" : null
}

/** Until when the current step waits. Null in a dispute (BR-14) and at the end. */
export function deadlineOf({
  state,
  ...deadlines
}: OrderDeadlines & { readonly state: OrderState }): Date | null {
  switch (state) {
    case "CREATED":
      return deadlines.depositDeadlineAt
    case "IN_CUSTODY":
      return deadlines.paymentDeadlineAt
    case "PAYMENT_MARKED":
      return deadlines.confirmationDeadlineAt
    default:
      return null
  }
}

/** The new deadline when an order enters `state` at `at`, if that state has one. */
export function deadlineOnEntering(
  state: OrderState,
  at: Date,
  paymentWindowMinutes: number
): Partial<OrderDeadlines> {
  const after = (minutes: number) =>
    new Date(at.getTime() + minutes * MS_PER_MINUTE)

  switch (state) {
    case "CREATED":
      return { depositDeadlineAt: after(DEPOSIT_WINDOW_MINUTES) }
    case "IN_CUSTODY":
      return { paymentDeadlineAt: after(paymentWindowMinutes) }
    case "PAYMENT_MARKED":
      return { confirmationDeadlineAt: after(CONFIRMATION_WINDOW_MINUTES) }
    default:
      return {}
  }
}

function isActorOf(order: OrderToMove, actor: OrderActor): boolean {
  if (actor.role === "platform") return true
  const role = roleIn(order, actor.userId)
  // The arbiter is never a party (OD-B06).
  return actor.role === "arbiter" ? role === null : role === actor.role
}

/**
 * FR-020, research §8.3: a party's dispute that was sent (landed, for a wallet) before the
 * settlement intent was accepted wins in ledger order, judged as if there were no intent; the move
 * drops the intent. One sent later is refused by the intent's lock.
 */
export function isDisputeBeforeIntent(
  order: Pick<OrderToMove, "settlementIntent" | "settlementIntentAt">,
  action: OrderAction,
  at: Date
): boolean {
  return (
    action === "PARTY_DISPUTE" &&
    order.settlementIntent !== null &&
    order.settlementIntentAt != null &&
    at.getTime() < order.settlementIntentAt.getTime()
  )
}

/** The new state, or why the order cannot move. */
export function checkTransition(
  order: OrderToMove,
  { action, actor, at, hasDeclaration }: TransitionRequest
): TransitionResult {
  const { from, to, by, time, timeIn = from } = RULES[action]

  if (!from.includes(order.state)) return { problem: "TRANSITION_NOT_ALLOWED" }
  if (!by.includes(actor.role) || !isActorOf(order, actor)) {
    return { problem: "ACTOR_NOT_ALLOWED" }
  }

  if (action === "BUYER_CANCELLATION" && !hasDeclaration) {
    return { problem: "DECLARATION_MISSING" }
  }

  if (
    order.settlementIntent !== null &&
    !isDisputeBeforeIntent(order, action, at)
  ) {
    // Its time limit was checked when it was accepted.
    return order.settlementIntent === action
      ? { to }
      : { problem: "SETTLEMENT_PENDING" }
  }

  if (time && timeIn.includes(order.state)) {
    const deadline = deadlineOf(order)
    if (!deadline) throw new Error("An order that waits has no deadline")
    const isOver = at.getTime() >= deadline.getTime()
    if (time === "before deadline" && isOver) {
      return { problem: "DEADLINE_PASSED" }
    }
    if (time === "after deadline" && !isOver) {
      return { problem: "DEADLINE_NOT_REACHED" }
    }
  }

  return { to }
}

/** What this person can start now. The declaration is asked when they cancel. */
export function actionsOf(
  order: OrderToMove,
  actor: OrderActor,
  now: Date
): OrderAction[] {
  if (order.settlementIntent !== null) return []

  return ORDER_ACTIONS.filter(
    (action) =>
      "to" in
      checkTransition(order, { action, actor, at: now, hasDeclaration: true })
  )
}

/** The step that the order waits for. A dispute waits for the arbiter. */
export const NEXT_STEPS = [
  { state: "CREATED", role: "seller", action: "DEPOSIT_VERIFIED" },
  { state: "IN_CUSTODY", role: "buyer", action: "PAYMENT_NOTICE" },
  { state: "PAYMENT_MARKED", role: "seller", action: "SELLER_CONFIRMATION" },
] as const satisfies readonly {
  state: OrderState
  role: OrderRole
  action: OrderAction
}[]

export function needsActionOf(
  order: OrderToMove,
  userId: string,
  now: Date
): boolean {
  const role = roleIn(order, userId)
  if (!role) return false

  const actions = actionsOf(order, { role, userId }, now)
  return NEXT_STEPS.some(
    (step) => step.state === order.state && actions.includes(step.action)
  )
}

interface OrderWallets {
  readonly buyerAddress: string
  readonly sellerAddress: string
  readonly platformAddresses: readonly string[]
}

/** Every wallet of an escrow is different (OD-B06, escrow-integration.md §2). */
export function areWalletsDistinct({
  buyerAddress,
  sellerAddress,
  platformAddresses,
}: OrderWallets): boolean {
  const addresses = [buyerAddress, sellerAddress, ...platformAddresses]
  return new Set(addresses).size === addresses.length
}

import "server-only"

import type { Actor, OrderState } from "@/domain/order"
import {
  checkTransition,
  deadlineOnEntering,
  escrowStepOf,
  isFinalState,
  type OrderAction,
  type OrderActor,
  type TransitionProblem,
} from "@/domain/order-state-machine"
import type { Order, Prisma } from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { actorRoleOf } from "@/lib/db/actor-role"

/** Everything an order has from the first moment, without what this file decides. */
type OrderConditions = Omit<
  Prisma.OrderUncheckedCreateInput,
  | "id"
  | "state"
  | "version"
  | "settlementIntent"
  | "settlementIntentAt"
  | "depositDeadlineAt"
  | "paymentDeadlineAt"
  | "confirmationDeadlineAt"
  | "closedAt"
  | "createdAt"
  | "updatedAt"
>

interface OrderOpening {
  readonly role: Extract<Actor, "buyer" | "seller">
  readonly userId: string
  readonly requestId: string
}

export interface OrderMove {
  readonly orderId: string
  readonly action: OrderAction
  /** Who started it, also when the platform confirms it later. */
  readonly actor: OrderActor
  readonly requestId: string
  /** The confirmed transaction that proves it, when the action has an on-chain step. */
  readonly escrowTransactionId?: string
  /** Money rows recorded with the move, or not at all (#57: the verifying deposit). */
  readonly money?: readonly Prisma.MoneyMovementCreateManyInput[]
  /** The `Dispute` row the move opens, with it or not at all (F-06: the confirmation timeout). */
  readonly opensDispute?: boolean
}

interface MovedOrder {
  readonly state: OrderState
  /** False when this escrow transaction had already moved the order. */
  readonly isNew: boolean
}

const PROBLEMS: Readonly<
  Record<TransitionProblem, { readonly status: number; readonly text: string }>
> = {
  TRANSITION_NOT_ALLOWED: {
    status: 409,
    text: "The order does not allow this in its state",
  },
  ACTOR_NOT_ALLOWED: { status: 403, text: "This person cannot do this" },
  SETTLEMENT_PENDING: { status: 409, text: "The order is being cancelled" },
  DEADLINE_PASSED: { status: 409, text: "The time for this is over" },
  DEADLINE_NOT_REACHED: { status: 409, text: "There is still time" },
  DECLARATION_MISSING: {
    status: 409,
    text: "The buyer must declare that no money was sent",
  },
}

/** FR-023: nothing starts and nothing moves on a held order until an operator lifts the hold. */
export function onHoldError(): ApiError {
  return new ApiError(
    409,
    "ORDER_ON_HOLD",
    "This order is on hold while the platform reviews it"
  )
}

/**
 * Puts the order on hold (F-13 #59), inside the caller's transaction, which holds the lock of the
 * order row. The hold is a mark, never a state: nothing else of the order changes.
 */
export async function setHold(
  tx: Prisma.TransactionClient,
  orderId: string,
  code: string
): Promise<void> {
  await tx.order.update({
    where: { id: orderId },
    data: { holdAt: new Date(), holdCode: code },
  })
}

/** Clears the hold (`OD-B20`), inside the caller's transaction. Never sets a state. */
export async function clearHold(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<void> {
  await tx.order.update({
    where: { id: orderId },
    data: { holdAt: null, holdCode: null },
  })
}

/**
 * Marks the settlement an order is bound to (F-06, `acceptSettlement`), inside the caller's
 * transaction, which holds the lock of the order row. A mark, never a state: from then on only
 * that action's move passes (FR-011), and `moveOrder` keeps it after the move.
 */
export async function setSettlementIntent(
  tx: Prisma.TransactionClient,
  orderId: string,
  intent: NonNullable<Order["settlementIntent"]>,
  at: Date
): Promise<Order> {
  return tx.order.update({
    where: { id: orderId },
    data: { settlementIntent: intent, settlementIntentAt: at },
  })
}

/** The answer for a transition that `checkTransition` refuses. */
export function transitionError(problem: TransitionProblem): ApiError {
  const { status, text } = PROBLEMS[problem]
  return new ApiError(status, problem, text)
}

/** Creates the order with its first history entry, in the transaction that takes the liquidity. */
export async function insertOrder(
  tx: Prisma.TransactionClient,
  conditions: OrderConditions,
  { role, userId, requestId }: OrderOpening
): Promise<Order> {
  const now = new Date()
  const { depositDeadlineAt } = deadlineOnEntering(
    "CREATED",
    now,
    conditions.paymentWindowMinutes
  )
  if (!depositDeadlineAt) throw new Error("A new order needs a deadline")

  const order = await tx.order.create({
    data: { ...conditions, createdAt: now, depositDeadlineAt },
  })
  await tx.orderTransition.create({
    data: {
      orderId: order.id,
      sequence: order.version,
      toState: order.state,
      actorRole: actorRoleOf(role),
      actorId: userId,
      reason: "OFFER_ACCEPTED",
      requestId,
    },
  })
  return order
}

async function findMoved(
  client: Prisma.TransactionClient,
  { orderId, escrowTransactionId }: OrderMove
): Promise<MovedOrder | null> {
  if (escrowTransactionId === undefined) return null

  const entry = await client.orderTransition.findFirst({
    where: { orderId, escrowTransactionId },
    select: { order: { select: { state: true } } },
  })
  return entry && { state: entry.order.state, isNew: false }
}

async function move(
  tx: Prisma.TransactionClient,
  request: OrderMove
): Promise<MovedOrder | null> {
  const { orderId: id, action, actor, requestId, escrowTransactionId } = request
  const moved = await findMoved(tx, request)
  if (moved) return moved

  const order = await tx.order.findUnique({
    where: { id },
    include: { cancellationDeclaration: { select: { id: true } } },
  })
  if (!order) {
    throw new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
  }
  if (order.holdAt) throw onHoldError()

  const { step, isRequired } = escrowStepOf(action, order.state)
  const proof =
    escrowTransactionId === undefined
      ? null
      : await tx.escrowTransaction.findFirst({
          where: {
            id: escrowTransactionId,
            orderId: id,
            action: step,
            status: "CONFIRMED",
          },
        })
  const now = new Date()
  const result = checkTransition(order, {
    action,
    actor,
    // What was sent in time counts, even if the network confirms it later.
    at: proof?.submittedAt ?? now,
    hasDeclaration: order.cancellationDeclaration !== null,
  })
  if ("problem" in result) throw transitionError(result.problem)
  if (!proof && (isRequired || escrowTransactionId !== undefined)) {
    // BR-01: never on the word of whoever calls.
    throw new Error(`${action} needs its confirmed escrow transaction`)
  }

  const { to } = result
  const version = order.version + 1
  // FR-020: a party's dispute sent before the intent won; the intent is dropped with the move, in
  // the same statement (the guard below still requires the intent this move was judged against).
  const dropsIntent =
    order.settlementIntent !== null && action !== order.settlementIntent
  // `holdAt` is checked again in the update itself: a hold set after the read, even one waiting on
  // this row, stops the move. So is the settlement intent: one accepted after the read (F-06,
  // `acceptSettlement` under the lock) stops any other move.
  const { count } = await tx.order.updateMany({
    where: {
      id,
      version: order.version,
      holdAt: null,
      settlementIntent: order.settlementIntent,
    },
    data: {
      state: to,
      version,
      ...deadlineOnEntering(to, now, order.paymentWindowMinutes),
      ...(isFinalState(to) && { closedAt: now }),
      ...(dropsIntent && { settlementIntent: null, settlementIntentAt: null }),
    },
  })
  if (count === 0) return null

  await tx.orderTransition.create({
    data: {
      orderId: id,
      sequence: version,
      fromState: order.state,
      toState: to,
      actorRole: actorRoleOf(actor.role),
      actorId: actor.role === "platform" ? null : actor.userId,
      reason: action,
      escrowTransactionId,
      requestId,
    },
  })
  if (request.opensDispute) {
    if (action !== "CONFIRMATION_TIMEOUT" && action !== "PARTY_DISPUTE") {
      throw new Error(`${action} opens no dispute`)
    }
    await tx.dispute.create({
      data: {
        orderId: id,
        reason: action,
        openedByRole: actorRoleOf(actor.role),
        openedById: actor.role === "platform" ? null : actor.userId,
        openedAt: now,
      },
    })
  }
  if (request.money && request.money.length > 0) {
    await tx.moneyMovement.createMany({
      data: [...request.money],
      skipDuplicates: true,
    })
  }
  if (to === "CANCELLED") {
    await tx.offer.update({
      where: { id: order.offerId },
      data: { availableAmount: { increment: order.assetAmount } },
    })
  }
  return { state: to, isNew: true }
}

/**
 * The only way to change the state of an order (BR-16). State, version, deadlines, history and
 * returned liquidity change together or not at all. A held order refuses (`409 ORDER_ON_HOLD`). The caller has already checked the session and,
 * for the arbiter, that they are the arbiter.
 */
export async function moveOrder(request: OrderMove): Promise<MovedOrder> {
  let failure: unknown
  try {
    const result = await db.$transaction((tx) => move(tx, request))
    if (result) return result
  } catch (error) {
    failure = error
  }
  // Somebody was faster: it can be this same confirmation, from another source. Its effect shows
  // up as a changed version, or as a state that no longer allows the action.
  const moved = await findMoved(db, request)
  if (moved) return moved
  if (failure) throw failure
  const current = await db.order.findUnique({
    where: { id: request.orderId },
    select: { holdAt: true },
  })
  if (current?.holdAt) throw onHoldError()

  throw new ApiError(
    409,
    "ORDER_CHANGED",
    "The order changed meanwhile. Look at it again"
  )
}

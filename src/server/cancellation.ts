import "server-only"

import { isDeclared, mayStillGiveCustody } from "@/domain/cancellation-rules"
import type { OrderState } from "@/domain/order"
import {
  checkTransition,
  isFinalState,
  type OrderActor,
  roleIn,
} from "@/domain/order-state-machine"
import type { Order } from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import { parseBody } from "@/lib/api/parse-body"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { createLogger } from "@/lib/logger"
import { cancelOrderSchema } from "@/lib/schemas/cancel-order.schema"

import { confirmEscrowTransaction } from "./escrow-transactions"
import { moveOrder, onHoldError, transitionError } from "./order-transitions"
import { confirmOpenSteps } from "./payment-notice"
import { hasSettlementKeys } from "./platform-signer"
import { acceptSettlement, hasOpenNotice } from "./settlement-intent"

/** The answer of `POST /api/orders/[id]/cancel` (contract §1). */
export interface CancelResult {
  readonly state: OrderState
  /** Funds may still return: the scheduler finishes it (`202`). */
  readonly isSettling: boolean
}

interface Options {
  readonly requestId: string
  /** When it was asked: what the deadline is checked against (FR-028). */
  readonly now?: Date
}

type CancelAction = "BUYER_CANCELLATION" | "SELLER_CANCELLATION"

function notFound(): ApiError {
  return new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
}

function inFlight(): ApiError {
  return new ApiError(
    409,
    "TRANSACTION_IN_FLIGHT",
    "A transaction of this order is being confirmed"
  )
}

function answerOf(
  order: Pick<Order, "state" | "settlementIntent">
): CancelResult {
  return {
    state: order.state,
    isSettling: order.settlementIntent !== null && !isFinalState(order.state),
  }
}

const readOrder = (orderId: string) =>
  db.order.findUnique({ where: { id: orderId } })

/** The order's rule now, with the same answers as under the lock (`acceptSettlement`). */
function assertMayCancel(
  order: Order,
  action: CancelAction,
  actor: OrderActor,
  hasDeclaration: boolean,
  now: Date
): void {
  if (order.holdAt) throw onHoldError()
  const request = { action, actor, at: now, hasDeclaration }
  const result = checkTransition(order, request)
  if (!("problem" in result)) return
  // A state where only the buyer may cancel (custody, BR-11): the seller gets 403, not 409 (contract §1).
  const asBuyer =
    action === "SELLER_CANCELLATION" &&
    result.problem === "TRANSITION_NOT_ALLOWED" &&
    checkTransition(order, { ...request, action: "BUYER_CANCELLATION" })
  const isBuyersOnly =
    asBuyer && "problem" in asBuyer && asBuyer.problem === "ACTOR_NOT_ALLOWED"
  throw transitionError(isBuyersOnly ? "ACTOR_NOT_ALLOWED" : result.problem)
}

/**
 * FR-004, FR-008: the seller's deposit that may still give custody is settled first, by hash and by
 * its checks, as the notice is in custody (F-05). One still sent, or confirmed and able to pass its
 * checks without its move yet, refuses the cancellation. A `BUILT` one does not: the intent then
 * refuses its send, and the settlement waits until it can no longer land (FR-006).
 */
async function settleDeposit(
  orderId: string,
  requestId: string
): Promise<void> {
  const open = await db.escrowTransaction.findMany({
    where: {
      orderId,
      OR: [
        { action: { in: ["DEPLOY", "FUND"] }, status: "SUBMITTED" },
        { action: "FUND", status: "CONFIRMED", transitions: { none: {} } },
      ],
    },
    select: { id: true },
    orderBy: { builtAt: "asc" },
  })
  const statuses = []
  for (const { id } of open) {
    statuses.push(await confirmEscrowTransaction(id, { requestId }))
  }
  const order = await readOrder(orderId)
  if (order?.state !== "CREATED") return
  for (const status of statuses) {
    if (status.status === "SUBMITTED") throw inFlight()
    const isUnmovedFund =
      status.action === "FUND" &&
      status.status === "CONFIRMED" &&
      (await db.orderTransition.count({
        where: { orderId, escrowTransactionId: status.id },
      })) === 0
    if (isUnmovedFund && mayStillGiveCustody(status.check)) throw inFlight()
  }
}

/**
 * FR-010: the buyer's notice is settled first (`confirmOpenSteps`, F-05); one still sent, or
 * confirmed with a move that may still apply (`hasOpenNotice`), refuses the cancellation. One
 * refused for good does not. `acceptSettlement` checks it again under the lock.
 */
async function settleNotice(
  orderId: string,
  requestId: string,
  now: Date
): Promise<void> {
  await confirmOpenSteps(orderId, "MARK_PAID", { requestId })
  const order = await readOrder(orderId)
  if (order?.state === "IN_CUSTODY" && (await hasOpenNotice(db, order, now))) {
    throw inFlight()
  }
}

/**
 * FR-005: in `CREATED` with no escrow and no deposit build that could still land, there is nothing to
 * return: the order is cancelled now, with no call, and the offer gets its amount back (`moveOrder`).
 * Read after the intent is accepted, which refuses any new build or send. Two requests at once move
 * it once; a move refused meanwhile (a hold) leaves it to the scheduler.
 */
async function cancelIfNothingToReturn(
  order: Order,
  actor: OrderActor,
  now: Date,
  requestId: string
): Promise<void> {
  const intent = order.settlementIntent
  if (order.state !== "CREATED" || intent === null) return
  const [escrow, deployed, live] = await Promise.all([
    db.escrow.findUnique({
      where: { orderId: order.id },
      select: { id: true },
    }),
    db.escrowTransaction.findFirst({
      where: { orderId: order.id, action: "DEPLOY", status: "CONFIRMED" },
      select: { id: true },
    }),
    db.escrowTransaction.findFirst({
      where: {
        orderId: order.id,
        action: { in: ["DEPLOY", "FUND"] },
        status: "BUILT",
        expiresAt: { gt: now },
      },
      select: { id: true },
    }),
  ])
  if (escrow || deployed || live) return
  try {
    await moveOrder({ orderId: order.id, action: intent, actor, requestId })
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
  }
}

/**
 * `POST /api/orders/[id]/cancel` (#75, #76, contract §1). A party only: anyone else gets the same
 * 404, before the body is read. The buyer's declaration comes only from the strict body and is
 * required whatever the screen did (FR-002); the seller sends none. In `CREATED` either party
 * cancels; in `IN_CUSTODY` only the buyer, before the payment deadline, with no notice on its way
 * and with the platform keys configured (FR-009, FR-010, FR-029). Accepting writes the intent and
 * the declaration together (`acceptSettlement`, FR-003, FR-011). Asking again gives the same answer,
 * also once the order is cancelled.
 */
export async function cancelOrder(
  session: AuthSession,
  orderId: string,
  request: Request,
  { requestId, now = new Date() }: Options
): Promise<CancelResult> {
  const log = createLogger({ requestId, action: "order.cancel" })
  const found = await readOrder(orderId)
  const role = found && roleIn(found, session.userId)
  if (!found || !role) throw notFound()

  const { declaration } = await parseBody(request, cancelOrderSchema)
  if (role === "seller" && declaration !== undefined) {
    throw new ApiError(
      400,
      "VALIDATION_FAILED",
      "The request is not valid: declaration"
    )
  }
  const action: CancelAction =
    role === "buyer" ? "BUYER_CANCELLATION" : "SELLER_CANCELLATION"
  const actor: OrderActor = { role, userId: session.userId }
  const declared = role === "buyer" && isDeclared(declaration)

  let order = found
  const isRepeated = order.settlementIntent === action
  if (isRepeated && isFinalState(order.state)) {
    if (role === "buyer" && !declared) {
      throw transitionError("DECLARATION_MISSING")
    }
    return answerOf(order)
  }
  assertMayCancel(order, action, actor, declared, now)

  if (!isRepeated) {
    if (order.state === "CREATED") {
      await settleDeposit(orderId, requestId)
      order = (await readOrder(orderId)) ?? order
    }
    if (order.state === "IN_CUSTODY") {
      assertMayCancel(order, action, actor, declared, now)
      if (!hasSettlementKeys()) {
        throw new ApiError(
          503,
          "SETTLEMENT_UNAVAILABLE",
          "Cancellation is unavailable right now. Try again later"
        )
      }
      await settleNotice(orderId, requestId, now)
    }
  }

  const accepted = await acceptSettlement(orderId, action, actor, {
    requestId,
    declaration: declared ? { textVersion: declaration.textVersion } : null,
    now,
  })
  await cancelIfNothingToReturn(accepted.order, actor, now, requestId)

  const result = answerOf((await readOrder(orderId)) ?? accepted.order)
  log.info("order.cancel_accepted", {
    orderId,
    intent: action,
    isNew: accepted.isNew,
    state: result.state,
    isSettling: result.isSettling,
  })
  return result
}

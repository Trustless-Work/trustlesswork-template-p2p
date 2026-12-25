import "server-only"

import { MILESTONE_STATUS_PAID } from "@/domain/escrow-config"
import { checkTransition, roleIn } from "@/domain/order-state-machine"
import type { EscrowParties } from "@/domain/outside-action"
import { isNoticeBuild, noticeEvidence } from "@/domain/payment-notice"
import type {
  Escrow,
  EscrowTransaction,
  Order,
} from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { createLogger, type Logger } from "@/lib/logger"
import { readInvocation } from "@/lib/stellar-transaction"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import { isStellarContractAddress, type StellarContractAddress } from "@/types"

import {
  confirmEscrowTransaction,
  storeBuilt,
  type TransactionStatus,
} from "./escrow-transactions"
import { onHoldError, transitionError } from "./order-transitions"

/** The buyer's notice to sign (contract §2). */
export interface BuiltNotice {
  readonly id: string
  readonly action: "MARK_PAID"
  readonly unsignedXdr: string
  readonly txHash: string
  readonly expiresAt: string
}

interface Options {
  readonly requestId: string
}

type NoticeOrder = Order & { escrow: Escrow | null }

function notFound(): ApiError {
  return new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
}

function escrowUnavailable(cause?: unknown): ApiError {
  return new ApiError(
    503,
    "ESCROW_UNAVAILABLE",
    "The payment notice cannot be prepared right now. Try again later",
    { cause }
  )
}

/**
 * The buyer, with the wallet frozen in the order, in `IN_CUSTODY`, before the payment deadline, not
 * held (FR-006, FR-034). Checked before the build and again under the lock of the order.
 */
function assertBuyerMayMarkPaid(
  order: Order,
  session: AuthSession,
  now: Date
): void {
  const role = roleIn(order, session.userId)
  if (!role) throw notFound()
  if (role !== "buyer" || session.walletAddress !== order.buyerAddress) {
    throw new ApiError(403, "ACTOR_NOT_ALLOWED", "This person cannot do this")
  }
  if (order.holdAt) throw onHoldError()
  const result = checkTransition(order, {
    action: "PAYMENT_NOTICE",
    actor: { role, userId: session.userId },
    at: now,
    hasDeclaration: false,
  })
  if (!("problem" in result)) return
  if (result.problem === "TRANSITION_NOT_ALLOWED") {
    throw new ApiError(
      409,
      "ORDER_STATE_NOT_ALLOWED",
      "The payment can only be marked while the seller's USDC is in custody"
    )
  }
  throw transitionError(result.problem)
}

async function findNoticeOrder(
  session: AuthSession,
  orderId: string
): Promise<NoticeOrder> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    include: { escrow: true },
  })
  if (!order || !roleIn(order, session.userId)) throw notFound()
  return order
}

function toBuilt(transaction: EscrowTransaction): BuiltNotice {
  const { id, action, unsignedXdr, txHash, expiresAt } = transaction
  if (action !== "MARK_PAID" || !unsignedXdr) {
    throw new Error("Not a payment notice waiting for its signature")
  }
  return { id, action, unsignedXdr, txHash, expiresAt: expiresAt.toISOString() }
}

/** The opaque id of the buyer's latest receipt, or null without one (OD-B14). */
async function latestReceipt(order: Order): Promise<string | null> {
  const receipt = await db.evidence.findFirst({
    where: {
      orderId: order.id,
      submittedById: order.buyerId,
      context: "PAYMENT_RECEIPT",
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  })
  return receipt && noticeEvidence(receipt.id)
}

type NoticeParties = EscrowParties & {
  readonly contractId: StellarContractAddress
}

function partiesOf(order: NoticeOrder): NoticeParties {
  const { escrow } = order
  if (!escrow || !isStellarContractAddress(escrow.contractId)) {
    throw new Error("A payment notice needs the order's escrow")
  }
  return {
    contractId: escrow.contractId,
    buyerAddress: order.buyerAddress,
    sellerAddress: order.sellerAddress,
  }
}

/**
 * Trustless Work builds the notice. Anything but exactly that call, with `evidence`, is never
 * stored: 503 and an alert for the operator, as for the release.
 */
async function buildNotice(
  order: NoticeOrder,
  parties: NoticeParties,
  evidence: string | null,
  log: Logger
): Promise<string> {
  let unsignedXdr: string
  try {
    const built = await trustlessWork().buildChangeMilestoneStatus({
      contractId: parties.contractId,
      signer: order.buyerAddress,
      status: MILESTONE_STATUS_PAID,
      ...(evidence !== null && { evidence }),
    })
    unsignedXdr = built.unsignedXdr
  } catch (error) {
    if (!isEscrowServiceError(error)) throw error
    log.warn("payment_notice.build_failed", {
      operation: error.operation,
      kind: error.kind,
      code: error.code,
      twTraceId: error.traceId,
    })
    throw escrowUnavailable(error)
  }
  const call = readInvocation(unsignedXdr)
  if (!isNoticeBuild(call, parties, evidence)) {
    log.error("payment_notice.build_mismatch", {
      alert: true,
      orderId: order.id,
      contractId: parties.contractId,
      functionName: call?.functionName ?? null,
    })
    throw escrowUnavailable()
  }
  return unsignedXdr
}

/**
 * The buyer's *I have paid* to sign (FR-006, FR-007, contract §2): `change-milestone-status` index
 * 0 → `payment_marked`, with the opaque id of the buyer's latest receipt. A live build is returned
 * again only while it names that receipt (decoded from its XDR); after a newer receipt a new one is
 * built, and the older build is left to the network (only one notice can move the order). The rules
 * are checked again under the lock of the order. Signing, sending and confirming are the F-04 routes.
 */
export async function preparePaymentNotice(
  session: AuthSession,
  orderId: string,
  { requestId }: Options
): Promise<BuiltNotice> {
  const log = createLogger({ requestId, action: "payment_notice.prepare" })
  const found = await findNoticeOrder(session, orderId)
  assertBuyerMayMarkPaid(found, session, new Date())

  // Open transactions first, by hash: one that landed may have moved the order or ended a build.
  const open = await db.escrowTransaction.findMany({
    where: { orderId, status: { in: ["BUILT", "SUBMITTED"] } },
    select: { id: true },
  })
  for (const { id } of open) await confirmEscrowTransaction(id, { requestId })

  const order = await findNoticeOrder(session, orderId)
  assertBuyerMayMarkPaid(order, session, new Date())
  const parties = partiesOf(order)
  const evidence = await latestReceipt(order)
  const serves = ({ unsignedXdr }: EscrowTransaction) =>
    unsignedXdr !== null &&
    isNoticeBuild(readInvocation(unsignedXdr), parties, evidence)

  const live = (
    await db.escrowTransaction.findMany({
      where: {
        orderId,
        action: "MARK_PAID",
        status: "BUILT",
        signerAddress: order.buyerAddress,
      },
      orderBy: { builtAt: "desc" },
    })
  ).find(serves)
  if (live) return toBuilt(live)

  const unsignedXdr = await buildNotice(order, parties, evidence, log)
  const { transaction } = await storeBuilt(
    orderId,
    {
      action: "MARK_PAID",
      unsignedXdr,
      contractId: parties.contractId,
      escrowId: order.escrow?.id ?? null,
      signer: {
        role: "buyer",
        userId: session.userId,
        address: order.buyerAddress,
      },
    },
    {
      requestId,
      assertAllowed: (fresh) =>
        assertBuyerMayMarkPaid(fresh, session, new Date()),
      serves,
    }
  )
  return toBuilt(transaction)
}

/**
 * For F-06 (FR-035): before a timeout acts, the step its deadline guards is settled and applied:
 * `MARK_PAID` before the payment timeout, `APPROVE_AND_RELEASE` before the confirmation timeout.
 * Every `SUBMITTED` transaction of that action is confirmed by hash, and every `CONFIRMED` one with
 * no transition yet gets its effect applied again. One that landed in time moves the order by the
 * time it was sent, so the timeout then finds nothing to do.
 *
 * F-06 acts only if the order is still in the guarded state afterwards **and** no transaction of
 * that action is still `SUBMITTED` or `CONFIRMED` without a transition (a hold, a read not
 * readable yet, an earlier step pending): such a step may still count, so the timeout waits for
 * the next tick. No session: the caller decides.
 */
export async function confirmOpenSteps(
  orderId: string,
  action: "MARK_PAID" | "APPROVE_AND_RELEASE",
  { requestId }: Options
): Promise<TransactionStatus[]> {
  const open = await db.escrowTransaction.findMany({
    where: {
      orderId,
      action,
      OR: [
        { status: "SUBMITTED" },
        { status: "CONFIRMED", transitions: { none: {} } },
      ],
    },
    select: { id: true },
    orderBy: { builtAt: "asc" },
  })
  const statuses: TransactionStatus[] = []
  for (const { id } of open) {
    statuses.push(await confirmEscrowTransaction(id, { requestId }))
  }
  return statuses
}

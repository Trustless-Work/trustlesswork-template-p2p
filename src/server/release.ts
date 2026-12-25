import "server-only"

import { checkTransition, roleIn } from "@/domain/order-state-machine"
import { isReleaseInvocation } from "@/domain/outside-action"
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
import { isStellarContractAddress } from "@/types"

import { storeBuilt } from "./escrow-transactions"
import { onHoldError, transitionError } from "./order-transitions"

/** The seller's release to sign (contract §3): the same build while it is valid. */
export interface PreparedRelease {
  readonly id: string
  readonly action: "APPROVE_AND_RELEASE"
  readonly unsignedXdr: string
  readonly txHash: string
  readonly expiresAt: string
}

interface ReleaseOptions {
  readonly requestId: string
}

type ReleaseOrder = Order & {
  escrow: Escrow | null
  escrowTransactions: EscrowTransaction[]
}

function escrowUnavailable(cause?: unknown): ApiError {
  return new ApiError(
    503,
    "ESCROW_UNAVAILABLE",
    "The release is not available right now. Try again later",
    { cause }
  )
}

/**
 * Only the seller, with the wallet frozen in the order, in `PAYMENT_MARKED`, before the
 * confirmation deadline, and not held (FR-011, FR-031, FR-034). Checked again under the lock.
 */
function assertSellerMayRelease(
  order: Order,
  session: AuthSession,
  now: Date
): void {
  const role = roleIn(order, session.userId)
  if (role !== "seller" || session.walletAddress !== order.sellerAddress) {
    throw new ApiError(403, "ACTOR_NOT_ALLOWED", "This person cannot do this")
  }
  if (order.holdAt) throw onHoldError()
  if (order.state !== "PAYMENT_MARKED") {
    throw new ApiError(
      409,
      "ORDER_STATE_NOT_ALLOWED",
      "The order cannot be released in its state"
    )
  }
  const result = checkTransition(order, {
    action: "SELLER_CONFIRMATION",
    actor: { role, userId: session.userId },
    at: now,
    hasDeclaration: false,
  })
  if ("problem" in result) throw transitionError(result.problem)
}

function toPrepared(transaction: EscrowTransaction): PreparedRelease {
  const { id, action, unsignedXdr, txHash, expiresAt } = transaction
  if (action !== "APPROVE_AND_RELEASE" || !unsignedXdr) {
    throw new Error("Not a release waiting for its signature")
  }
  return {
    id,
    action,
    unsignedXdr,
    txHash,
    expiresAt: expiresAt.toISOString(),
  }
}

/**
 * What Trustless Work built, read before it is stored: exactly one
 * `approve_and_release_milestones([0])` on this order's escrow, signed and sent by its seller. The
 * release cannot be undone, so anything else is refused and alerted, never handed to the wallet.
 */
async function buildRelease(
  order: ReleaseOrder,
  contractId: string,
  log: Logger
): Promise<string> {
  if (!isStellarContractAddress(contractId)) {
    throw new Error("A release needs the order's escrow")
  }
  let unsignedXdr: string
  try {
    ;({ unsignedXdr } = await trustlessWork().buildApproveAndRelease({
      contractId,
      signer: order.sellerAddress,
      milestoneIndexes: [0],
    }))
  } catch (error) {
    if (!isEscrowServiceError(error)) throw error
    log.warn("release.build_failed", {
      orderId: order.id,
      kind: error.kind,
      code: error.code,
      twTraceId: error.traceId,
    })
    throw escrowUnavailable(error)
  }

  const call = readInvocation(unsignedXdr)
  const isThisRelease = isReleaseInvocation(
    { successful: true, call },
    {
      contractId,
      buyerAddress: order.buyerAddress,
      sellerAddress: order.sellerAddress,
    }
  )
  if (!isThisRelease) {
    log.error("release.build_mismatch", {
      alert: true,
      orderId: order.id,
      contractId,
      functionName: call?.functionName ?? null,
    })
    throw escrowUnavailable()
  }
  return unsignedXdr
}

/**
 * The seller's *Confirm and release* to sign (FR-011, FR-013): one `approve-and-release-milestones`
 * `[0]`, through the F-04 pipeline. A build that is still valid is returned again, never built anew;
 * the rules are checked again under the lock of the order. Submit and confirm are the existing
 * routes; the order completes only once the chain shows the release (FR-014).
 */
export async function prepareRelease(
  session: AuthSession,
  orderId: string,
  { requestId }: ReleaseOptions
): Promise<PreparedRelease> {
  const log = createLogger({ requestId, action: "release.prepare" })
  const order = await db.order.findUnique({
    where: { id: orderId },
    include: { escrow: true, escrowTransactions: true },
  })
  // The arbiter is never a party: the same 404 as a stranger.
  if (!order || !roleIn(order, session.userId)) {
    throw new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
  }
  const now = new Date()
  assertSellerMayRelease(order, session, now)

  const live = order.escrowTransactions.find(
    (transaction) =>
      transaction.action === "APPROVE_AND_RELEASE" &&
      transaction.status === "BUILT" &&
      transaction.signerAddress === order.sellerAddress &&
      transaction.expiresAt > now
  )
  if (live) return toPrepared(live)

  const contractId = order.escrow?.contractId
  if (!order.escrow || !contractId) {
    throw new Error("An order past custody has its escrow")
  }
  const unsignedXdr = await buildRelease(order, contractId, log)
  const { transaction } = await storeBuilt(
    orderId,
    {
      action: "APPROVE_AND_RELEASE",
      unsignedXdr,
      signer: {
        role: "seller",
        userId: session.userId,
        address: order.sellerAddress,
      },
      contractId,
      escrowId: order.escrow.id,
    },
    {
      requestId,
      assertAllowed: (fresh) =>
        assertSellerMayRelease(fresh, session, new Date()),
    }
  )
  return toPrepared(transaction)
}

import "server-only"

import {
  excessFromRows,
  isExcessReturnInvocation,
  shouldReturnExcess,
} from "@/domain/excess"
import type { MovementKind } from "@/domain/money-movements"
import { isReleaseFinal } from "@/domain/outside-action"
import type { Order } from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { createLogger, describeError } from "@/lib/logger"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import { type DecimalAmount, isStellarContractAddress } from "@/types"

import { storeBuilt } from "./escrow-transactions"
import { hasSettlementResolverKey, platformSubmit } from "./platform-signer"

/** The Trustless Work calls of one return: balance, escrow, build and send (research §7). */
export const EXCESS_CALLS = 4

/** What one look at an order's excess came to. */
export type ExcessOutcome =
  /** Nothing to return (the common case): no Trustless Work call was made. */
  | "none"
  /** Signed and sent: the scheduler's transactions step and `reconcileOrder` confirm it by hash. */
  | "sent"
  /** Not now: a transaction of the order is open, or the chain does not read released yet. */
  | "waiting"
  /** A call failed or the send was refused: tried again on the order's next visit (FR-020). */
  | "failed"
  /** No settlement resolver key: the app runs without the excess return. */
  | "unavailable"

interface ExcessOptions {
  readonly requestId: string
  readonly now?: Date
}

function notCompleted(order: Order): void {
  if (order.state !== "COMPLETED") {
    throw new ApiError(409, "ORDER_CHANGED", "The order is not completed")
  }
}

/**
 * Returns the whole remaining balance of a completed order's escrow to its seller (FR-017–FR-020),
 * signed by the settlement resolver. Idempotent. Everything is checked from the database first, with
 * no Trustless Work call: the order is `COMPLETED` by an applied, confirmed release, not held, has no
 * open transaction, and its money rows show an excess of at least `MIN_EXCESS` inside the watch
 * window. Only then the chain: the balance (also ≥ `MIN_EXCESS`) and the escrow released by the
 * seller. The only address ever paid is `order.sellerAddress`, checked again in the built XDR.
 */
export async function returnExcess(
  orderId: string,
  { requestId, now = new Date() }: ExcessOptions
): Promise<ExcessOutcome> {
  const log = createLogger({ requestId, action: "excess.return" })
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      escrow: { select: { id: true, contractId: true } },
      moneyMovements: { select: { kind: true, amount: true } },
    },
  })
  const { escrow } = order
  if (order.state !== "COMPLETED" || order.holdAt || !escrow) return "none"
  const contractId = escrow.contractId
  if (!isStellarContractAddress(contractId)) return "none"

  const release = await db.orderTransition.findFirst({
    where: {
      orderId,
      toState: "COMPLETED",
      escrowTransaction: { action: "APPROVE_AND_RELEASE", status: "CONFIRMED" },
    },
    select: { id: true },
  })
  if (!release) return "none"
  const excess = excessFromRows(
    order.moneyMovements.map(({ kind, amount }) => ({
      kind: kind as MovementKind,
      amount: amount.toFixed(7) as DecimalAmount,
    }))
  )
  if (!shouldReturnExcess(excess, order, now)) return "none"
  const open = await db.escrowTransaction.findFirst({
    where: { orderId, status: { in: ["BUILT", "SUBMITTED"] } },
    select: { id: true },
  })
  if (open) return "waiting"

  const resolver = serverEnv.escrow.platformAddresses?.settlementResolver
  if (!resolver || !hasSettlementResolverKey()) return "unavailable"

  try {
    const balance = await trustlessWork().readOnChainBalance(contractId)
    if (!shouldReturnExcess(balance, order, now)) {
      log.info("excess.below_minimum", { orderId, contractId })
      return "none"
    }
    const onChain = await trustlessWork().readOnChainEscrow(contractId)
    if (
      !isReleaseFinal(onChain, order.sellerAddress) ||
      onChain.dispute.isDisputed
    ) {
      log.warn("excess.not_released", { orderId, contractId })
      return "waiting"
    }

    const built = await trustlessWork().buildWithdrawRemainingFunds({
      contractId,
      signer: resolver,
      distributions: [{ address: order.sellerAddress, amount: balance }],
    })
    const { transaction, isNew } = await storeBuilt(
      orderId,
      {
        action: "WITHDRAW_EXCESS",
        unsignedXdr: built.unsignedXdr,
        signer: { role: "platform", userId: null, address: resolver },
        contractId,
        escrowId: escrow.id,
      },
      { requestId, assertAllowed: notCompleted }
    )
    // Another run built it first and sends it: one return at a time.
    if (!isNew) return "waiting"

    const submitted = await platformSubmit(transaction.id, {
      requestId,
      now,
      assertOrder: notCompleted,
      isExpected: (call) =>
        isExcessReturnInvocation(call, {
          contractId,
          resolverAddress: resolver,
          sellerAddress: order.sellerAddress,
          amount: balance,
        }),
    })
    if (submitted.outcome === "refused") return "failed"
    log.info("excess.sent", {
      orderId,
      txHash: transaction.txHash,
      amount: balance,
    })
    return "sent"
  } catch (error) {
    const known = isEscrowServiceError(error) ? error : null
    if (!known && !(error instanceof ApiError)) throw error
    log.warn("excess.failed", {
      orderId,
      kind: known?.kind,
      code: known ? known.code : (error as ApiError).code,
      twTraceId: known?.traceId,
      ...(known ? {} : describeError(error)),
    })
    return "failed"
  }
}

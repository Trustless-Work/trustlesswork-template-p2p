import "server-only"

import {
  type DepositCheck,
  type DepositCheckReason,
  type DepositReads,
  type ExpectedDeposit,
  isCovered,
  verifyDeposit,
} from "@/domain/deposit-verification"
import { EscrowRolesError } from "@/domain/escrow-config"
import type { Escrow, Order } from "@/generated/prisma/client"
import { toDecimalAmount } from "@/helpers/decimal.helper"
import { ApiError } from "@/lib/api/api-error"
import { writeAuditLog } from "@/lib/api/audit-log"
import { db } from "@/lib/db"
import { createLogger, describeError, type Logger } from "@/lib/logger"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import type { EscrowDepositRow } from "@/domain/deposit-verification"
import { isStellarContractAddress, type StellarContractAddress } from "@/types"

import { expectedEscrowConfig } from "./escrow-config"
import { moveOrder } from "./order-transitions"

/** The read-model has not indexed the escrow yet (research §2 "Pending vs failed"). */
const NOT_INDEXED = "ESCROW_NOT_FOUND"
/** 200 deposits a page: an order needs one, a few more are excess or dust. */
export const MAX_DEPOSIT_PAGES = 10
const FAILED = "DEPOSIT_CHECK_FAILED"
const PASSED: DepositCheck = { result: "pass", reason: null }

interface CheckOptions {
  readonly requestId: string
}

const UNREADABLE: DepositCheck = { result: "pending", reason: "UNREADABLE" }

/**
 * Deposit pages (newest first) until the seller's deposits cover the amount, the last page, or the
 * bound. Sums only grow: once covered, the unread pages cannot change the answer, so dust from
 * strangers cannot hold a funded order (escrow-integration §7).
 */
async function readDeposits(
  contractId: StellarContractAddress,
  expected: ExpectedDeposit
): Promise<{ rows: EscrowDepositRow[]; isComplete: boolean }> {
  const rows: EscrowDepositRow[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_DEPOSIT_PAGES; page += 1) {
    const { data, hasMore, nextCursor } =
      await trustlessWork().readEscrowDeposits(contractId, cursor)
    rows.push(
      ...data.map(({ fromAddress, amount, assetInfo }) => ({
        fromAddress,
        amount,
        assetContractId: assetInfo.contractId,
      }))
    )
    const covered = isCovered(
      rows,
      expected.sellerAddress,
      expected.config.trustline.contractId,
      expected.amount
    )
    if (covered || !hasMore || !nextCursor) return { rows, isComplete: true }
    cursor = nextCursor
  }
  return { rows, isComplete: false }
}

/**
 * Reads the escrow from the chain and the read-model, one call after another (rate limits). Network
 * only, no lock held. A read-model 404 is "not indexed yet".
 */
async function readEscrow(
  contractId: StellarContractAddress,
  expected: ExpectedDeposit
): Promise<DepositReads> {
  const tw = trustlessWork()
  const onChain = await tw.readOnChainEscrow(contractId)
  const balance = await tw.readOnChainBalance(contractId)
  const deposits = await readDeposits(contractId, expected)
  let indexed: DepositReads["indexed"] = null
  try {
    const { escrow } = await tw.readEscrow(contractId)
    indexed = {
      contractId: escrow.contractId,
      type: escrow.type,
      contractVersion: escrow.contractVersion,
      anomalies: escrow.anomalies,
      lastLedgerSeq: escrow.lastLedgerSeq,
      engagementId: escrow.snapshot.engagementId,
    }
  } catch (error) {
    if (!isEscrowServiceError(error) || error.code !== NOT_INDEXED) throw error
  }
  return {
    indexed,
    onChain,
    balance,
    deposits: deposits.rows,
    depositsComplete: deposits.isComplete,
  }
}

/**
 * Records a failed check once per fund transaction and reason: repeated confirmations of the same
 * failure do not flood the audit log; a new reason, or a new fund, is recorded.
 */
async function recordFailure(
  order: Order,
  fundId: string,
  reason: DepositCheckReason,
  requestId: string,
  log: Logger
): Promise<void> {
  log.warn("deposit.check_failed", {
    orderId: order.id,
    reason,
  })
  const seen = await db.auditLog.findFirst({
    where: {
      entityType: "Order",
      entityId: order.id,
      errorCode: FAILED,
      AND: [
        { metadata: { path: ["reason"], equals: reason } },
        { metadata: { path: ["fundTransactionId"], equals: fundId } },
      ],
    },
    select: { id: true },
  })
  if (seen) return
  await writeAuditLog({
    requestId,
    action: "deposit.check",
    entityType: "Order",
    entityId: order.id,
    actor: { role: "platform", id: null },
    outcome: "REJECTED",
    errorCode: FAILED,
    metadata: { reason, fundTransactionId: fundId },
  })
}

function expectedOf(
  order: Order & { escrow: Escrow },
  fundLedger: bigint | null
): ExpectedDeposit | DepositCheck {
  let config
  try {
    config = expectedEscrowConfig(order)
  } catch (error) {
    if (!(error instanceof EscrowRolesError)) throw error
    return { result: "failed", reason: "CONFIG_MISMATCH" }
  }
  if (!config) return UNREADABLE
  return {
    orderId: order.id,
    contractId: order.escrow.contractId,
    sellerAddress: order.sellerAddress,
    amount: toDecimalAmount(order.assetAmount),
    config,
    fundLedger: fundLedger === null ? null : Number(fundLedger),
  }
}

/**
 * The deposit checks of escrow-integration §7 on the confirmed fund of the order (FR-024 to FR-027).
 * Pass → `moveOrder(DEPOSIT_VERIFIED)`, the only writer of the state. Pending → nothing recorded,
 * tried again at the next confirmation. Failed → audited, the order stays `CREATED`. No session:
 * the confirm route, F-13 and F-06 call it with ids only. Null when there is no confirmed fund.
 */
export async function recheckDeposit(
  orderId: string,
  { requestId }: CheckOptions
): Promise<DepositCheck | null> {
  const log = createLogger({ requestId, action: "deposit.check" })
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      escrow: true,
      escrowTransactions: {
        where: { action: "FUND", status: "CONFIRMED" },
        orderBy: { confirmedAt: "desc" },
        take: 1,
      },
      transitions: { where: { reason: "DEPOSIT_VERIFIED" }, take: 1 },
    },
  })
  const [fund] = order.escrowTransactions
  const { escrow } = order
  if (!fund || !escrow) return null
  if (order.transitions.length > 0) return PASSED
  if (order.state !== "CREATED") return null

  const expected = expectedOf({ ...order, escrow }, fund.ledgerSeq)
  if ("result" in expected) {
    if (expected.result === "failed") {
      await recordFailure(order, fund.id, expected.reason, requestId, log)
    }
    return expected
  }
  if (!isStellarContractAddress(escrow.contractId)) {
    throw new Error("A recorded escrow has no contract address")
  }

  let reads: DepositReads
  try {
    reads = await readEscrow(escrow.contractId, expected)
  } catch (error) {
    log.warn("deposit.read_failed", { orderId, ...describeError(error) })
    return UNREADABLE
  }
  const check = verifyDeposit(expected, reads)

  if (check.result === "failed") {
    await recordFailure(order, fund.id, check.reason, requestId, log)
    return check
  }
  if (check.result === "pending") {
    // Truncation is the one pending nobody would notice: a stranger's dust may hide the deposit.
    const level = check.reason === "DEPOSITS_TRUNCATED" ? "warn" : "info"
    log[level]("deposit.check_pending", { orderId, reason: check.reason })
    return check
  }

  try {
    // What was sent before the deadline counts: moveOrder takes the fund's submittedAt.
    const moved = await moveOrder({
      orderId,
      action: "DEPOSIT_VERIFIED",
      actor: { role: "seller", userId: order.sellerId },
      requestId,
      escrowTransactionId: fund.id,
    })
    log.info("deposit.verified", { orderId, isNew: moved.isNew })
  } catch (error) {
    // A cancelled or settling order never enters custody; its balance returns to the seller (F-06).
    if (!(error instanceof ApiError)) throw error
    log.warn("deposit.not_moved", { orderId, code: error.code })
  }
  return PASSED
}

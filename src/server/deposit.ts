import "server-only"

import { type DepositStep, nextDepositStep } from "@/domain/deposit"
import type { DepositCheck } from "@/domain/deposit-verification"
import { EscrowRolesError } from "@/domain/escrow-config"
import { compareAmounts } from "@/domain/money"
import { checkTransition, roleIn } from "@/domain/order-state-machine"
import type {
  Escrow,
  EscrowTransaction,
  Order,
  Prisma,
} from "@/generated/prisma/client"
import { toDecimalAmount } from "@/helpers/decimal.helper"
import { hasEnoughXlm } from "@/helpers/wallet-readiness.helper"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { HttpError } from "@/lib/http"
import { createLogger, describeError, type Logger } from "@/lib/logger"
import { readWallet } from "@/lib/stellar-network"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import {
  type DecimalAmount,
  isDecimalAmount,
  isStellarContractAddress,
} from "@/types"

import {
  confirmEscrowTransaction,
  type NewBuild,
  storeBuilt,
  toStatus,
  type TransactionStatus,
} from "./escrow-transactions"
import { expectedEscrowConfig } from "./escrow-config"
import { recheckDeposit } from "./deposit-verification"
import { onHoldError, transitionError } from "./order-transitions"

export type ReadinessProblem = "NO_XLM" | "NO_TRUSTLINE" | "NO_USDC"

export interface Readiness {
  readonly xlm: string
  readonly hasTrustline: boolean
  readonly assetBalance: string
  readonly problems: readonly ReadinessProblem[]
}

export interface DepositStatus {
  readonly step: DepositStep | null
  readonly transaction: TransactionStatus | null
  readonly contractId: string | null
  /** The seller's wallet; null for the buyer, or when Horizon cannot be read. */
  readonly readiness: Readiness | null
  /** The deposit checks (#50) once the fund is confirmed; null before. */
  readonly check: DepositCheck | null
  readonly deadlineAt: string
  readonly now: string
}

export interface BuiltTransaction {
  readonly id: string
  readonly action: "DEPLOY" | "FUND"
  readonly unsignedXdr: string
  readonly txHash: string
  readonly expiresAt: string
}

export type PrepareResult =
  | { readonly outcome: "built"; readonly transaction: BuiltTransaction }
  | {
      readonly outcome: "not_ready"
      readonly problems: readonly ReadinessProblem[]
    }

interface DepositOptions {
  readonly requestId: string
}

type DepositRecord = Order & {
  escrow: Escrow | null
  escrowTransactions: EscrowTransaction[]
}

function notFound(): ApiError {
  return new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
}

function conflict(code: string, message: string): ApiError {
  return new ApiError(409, code, message)
}

function escrowUnavailable(cause?: unknown): ApiError {
  return new ApiError(
    503,
    "ESCROW_UNAVAILABLE",
    "Deposits are not available right now. Try again later",
    { cause }
  )
}

async function findDepositOrder(
  session: AuthSession,
  orderId: string
): Promise<DepositRecord> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    include: { escrow: true, escrowTransactions: true },
  })
  if (!order || !roleIn(order, session.userId)) throw notFound()
  // Without the escrow settings the rest of the app works; deposits do not (#47).
  if (!serverEnv.escrow.platformAddresses) throw escrowUnavailable()
  return order
}

/** What the seller's wallet lacks for this order, read from Horizon (FR-019, TW-ENV-6). */
async function readReadiness(order: Order): Promise<Readiness> {
  const wallet = await readWallet(order.sellerAddress, {
    code: order.assetCode,
    issuer: order.assetIssuer,
  })
  const balance: DecimalAmount = isDecimalAmount(wallet.assetBalance)
    ? wallet.assetBalance
    : ("0" as DecimalAmount)
  const problems: ReadinessProblem[] = []
  if (!hasEnoughXlm(wallet)) problems.push("NO_XLM")
  if (!wallet.hasTrustline) problems.push("NO_TRUSTLINE")
  if (compareAmounts(balance, toDecimalAmount(order.assetAmount)) < 0) {
    problems.push("NO_USDC")
  }
  return {
    xlm: wallet.xlm,
    hasTrustline: wallet.hasTrustline,
    assetBalance: wallet.assetBalance,
    problems,
  }
}

/** Why there is nothing to build now. */
function noBuildError(step: DepositStep | null): ApiError {
  switch (step) {
    case "WAIT":
      return conflict(
        "TRANSACTION_IN_FLIGHT",
        "A transaction of this order is being confirmed"
      )
    case "VERIFY":
      return conflict("DEPOSIT_SENT", "The deposit was already sent")
    case null:
      return conflict(
        "TRANSITION_NOT_ALLOWED",
        "This order cannot take a deposit"
      )
    default:
      return conflict("DEPOSIT_STEP_CHANGED", "The deposit moved on. Reload")
  }
}

/** The seller, with the wallet frozen in the order, before the deadline (FR-023). */
function assertSellerMayDeposit(
  order: Order,
  session: AuthSession,
  now: Date
): void {
  const role = roleIn(order, session.userId)
  if (role !== "seller" || session.walletAddress !== order.sellerAddress) {
    throw new ApiError(403, "ACTOR_NOT_ALLOWED", "This person cannot do this")
  }
  if (order.holdAt) throw onHoldError()
  const result = checkTransition(order, {
    action: "DEPOSIT_VERIFIED",
    actor: { role, userId: session.userId },
    at: now,
    hasDeclaration: false,
  })
  if ("problem" in result) throw transitionError(result.problem)
}

function toBuilt(transaction: EscrowTransaction): BuiltTransaction {
  const { id, action, unsignedXdr, txHash, expiresAt } = transaction
  if ((action !== "DEPLOY" && action !== "FUND") || !unsignedXdr) {
    throw new Error("Not a deposit transaction waiting for its signature")
  }
  return {
    id,
    action,
    unsignedXdr,
    txHash,
    expiresAt: expiresAt.toISOString(),
  }
}

/** A refusal of Trustless Work before any signature, as the seller can understand it. */
function buildError(error: unknown, log: Logger): unknown {
  if (!isEscrowServiceError(error)) return error
  log.warn("deposit.build_failed", {
    operation: error.operation,
    kind: error.kind,
    code: error.code,
    twTraceId: error.traceId,
  })
  if (error.code === "ESCROW_RECEIVER_TRUSTLINE_MISSING") {
    return conflict(
      "BUYER_TRUSTLINE_MISSING",
      "The buyer's wallet cannot receive this asset yet"
    )
  }
  if (error.kind === "rejected") {
    // Our configuration was refused (for example a fractional fee, TW-API-7): the operator must act.
    log.error("deposit.config_rejected", {
      alert: true,
      code: error.code,
      twTraceId: error.traceId,
    })
    return new ApiError(
      502,
      "ESCROW_CONFIG_REJECTED",
      "Trustless Work refused the escrow of this order. The platform must fix its settings",
      { cause: error }
    )
  }
  return escrowUnavailable(error)
}

/** Resolves open transactions, and a landed deploy whose escrow is not recorded yet. */
async function settleOpen(
  order: DepositRecord,
  requestId: string
): Promise<void> {
  for (const transaction of order.escrowTransactions) {
    const isOpen = ["BUILT", "SUBMITTED"].includes(transaction.status)
    const isUnrecorded =
      transaction.action === "DEPLOY" &&
      transaction.status === "CONFIRMED" &&
      transaction.escrowId === null
    if (isOpen || isUnrecorded) {
      await confirmEscrowTransaction(transaction.id, { requestId })
    }
  }
}

/**
 * The deposit of an order, for one of its parties (contract `DepositStatus`). With a confirmed fund
 * it runs the deposit checks, which may move the order to custody through `moveOrder`.
 */
export async function getDepositStatus(
  session: AuthSession,
  orderId: string,
  { requestId }: DepositOptions
): Promise<DepositStatus> {
  const log = createLogger({ requestId, action: "deposit.read" })
  const found = await findDepositOrder(session, orderId)
  const isFundConfirmed = found.escrowTransactions.some(
    ({ action, status }) => action === "FUND" && status === "CONFIRMED"
  )
  const check = isFundConfirmed
    ? await recheckDeposit(orderId, { requestId })
    : null
  const order = isFundConfirmed
    ? await findDepositOrder(session, orderId)
    : found
  const now = new Date()

  const latest = order.escrowTransactions
    .filter(({ action }) => action === "DEPLOY" || action === "FUND")
    .sort((a, b) => b.builtAt.getTime() - a.builtAt.getTime())[0]

  let readiness: Readiness | null = null
  if (roleIn(order, session.userId) === "seller" && order.state === "CREATED") {
    try {
      readiness = await readReadiness(order)
    } catch (error) {
      log.warn("deposit.readiness_unavailable", describeError(error))
    }
  }

  return {
    step: nextDepositStep(
      order,
      order.escrow !== null,
      order.escrowTransactions,
      now
    ),
    transaction: latest
      ? await toStatus(
          latest,
          latest.action === "FUND" && latest.status === "CONFIRMED"
            ? check
            : null
        )
      : null,
    contractId: order.escrow?.contractId ?? null,
    readiness,
    check,
    deadlineAt: order.depositDeadlineAt.toISOString(),
    now: now.toISOString(),
  }
}

/**
 * The next transaction of the seller's deposit, to sign (FR-019 to FR-023): the deploy, or the
 * fund once the escrow is confirmed. A transaction that can still reach the ledger is returned
 * again, never built anew; the step is checked again under the lock of the order.
 */
export async function prepareDeposit(
  session: AuthSession,
  orderId: string,
  { requestId }: DepositOptions
): Promise<PrepareResult> {
  const log = createLogger({ requestId, action: "deposit.prepare" })
  const found = await findDepositOrder(session, orderId)
  assertSellerMayDeposit(found, session, new Date())

  await settleOpen(found, requestId)
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { escrow: true, escrowTransactions: true },
  })
  const now = new Date()
  assertSellerMayDeposit(order, session, now)
  const step = nextDepositStep(
    order,
    order.escrow !== null,
    order.escrowTransactions,
    now
  )
  if (step !== "DEPLOY" && step !== "FUND") throw noBuildError(step)

  let readiness: Readiness
  try {
    readiness = await readReadiness(order)
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    throw new ApiError(
      503,
      "STELLAR_UNAVAILABLE",
      "The network cannot be read right now. Try again later",
      { cause: error }
    )
  }
  if (readiness.problems.length > 0) {
    return { outcome: "not_ready", problems: readiness.problems }
  }

  const signer = order.sellerAddress
  const live = order.escrowTransactions.find(
    (tx) =>
      tx.action === step && tx.status === "BUILT" && tx.signerAddress === signer
  )
  if (live) return { outcome: "built", transaction: toBuilt(live) }

  const build = await buildWithTrustlessWork(order, step, log)
  const { transaction } = await storeBuilt(
    orderId,
    {
      ...build,
      signer: { role: "seller", userId: session.userId, address: signer },
    },
    {
      requestId,
      assertAllowed: (fresh, tx) =>
        assertStepUnderLock(fresh, tx, session, step),
    }
  )
  return { outcome: "built", transaction: toBuilt(transaction) }
}

async function buildWithTrustlessWork(
  order: DepositRecord,
  step: "DEPLOY" | "FUND",
  log: Logger
): Promise<Omit<NewBuild, "signer">> {
  if (step === "DEPLOY") {
    let config
    try {
      config = expectedEscrowConfig(order)
    } catch (error) {
      if (!(error instanceof EscrowRolesError)) throw error
      log.error("deposit.roles_invalid", { alert: true, orderId: order.id })
      throw conflict(
        "ESCROW_ROLES_INVALID",
        "The wallets of this order cannot form an escrow"
      )
    }
    if (!config) throw escrowUnavailable()
    try {
      const built = await trustlessWork().buildDeploy(config)
      return {
        action: "DEPLOY",
        unsignedXdr: built.unsignedXdr,
        contractId: built.contractId,
      }
    } catch (error) {
      throw buildError(error, log)
    }
  }

  const escrow = order.escrow
  if (!escrow || !isStellarContractAddress(escrow.contractId)) {
    throw new Error("A fund needs a confirmed escrow")
  }
  try {
    const built = await trustlessWork().buildFund({
      contractId: escrow.contractId,
      signer: order.sellerAddress,
      amount: toDecimalAmount(order.assetAmount),
    })
    return {
      action: "FUND",
      unsignedXdr: built.unsignedXdr,
      contractId: escrow.contractId,
      escrowId: escrow.id,
    }
  } catch (error) {
    throw buildError(error, log)
  }
}

/** The same rules on the fresh order, under its lock: a cancellation in between builds nothing. */
async function assertStepUnderLock(
  order: Order,
  tx: Prisma.TransactionClient,
  session: AuthSession,
  expected: "DEPLOY" | "FUND"
): Promise<void> {
  const now = new Date()
  assertSellerMayDeposit(order, session, now)
  const escrow = await tx.escrow.findUnique({ where: { orderId: order.id } })
  const transactions = await tx.escrowTransaction.findMany({
    where: { orderId: order.id },
    select: { action: true, status: true },
  })
  const step = nextDepositStep(order, escrow !== null, transactions, now)
  if (step !== expected) throw noBuildError(step)
}

import "server-only"

import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk"

import type { ContractCall } from "@/domain/outside-action"
import {
  type DisputeKind,
  disputeReason,
  isPlatformDisputeInvocation,
  isResolveToSellerInvocation,
} from "@/domain/settlement"
import type {
  Escrow,
  EscrowTransaction,
  Order,
} from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import { serverEnvSchema } from "@/lib/env/server-env-schema"
import { createLogger, type Logger } from "@/lib/logger"
import {
  inspectSignedXdr,
  readBuiltXdr,
  readInvocation,
} from "@/lib/stellar-transaction"
import type { DecimalAmount } from "@/types"

import { claimAndSend, type SubmitResult } from "./escrow-transactions"
import { raiseIntegrityAlert } from "./integrity"
import { onHoldError } from "./order-transitions"

// The only module that reads a platform secret key (plan.md, Constraints). The key is never logged,
// returned, audited or put in an error: not its value, not the error of parsing it.

/**
 * The server keys the platform signs escrow transactions with: the settlement resolver
 * (`disputeResolvers[1]`, OD-T04) for the excess return (#71) and a cancellation's resolve, and the
 * platform wallet for its disputes (F-06, FR-013, FR-026).
 */
const PLATFORM_KEYS = [
  "SETTLEMENT_RESOLVER_SECRET_KEY",
  "PLATFORM_WALLET_SECRET_KEY",
] as const

/** The keypair of a configured platform key whose address is `address`; null when none is. */
function keypairOf(address: string): Keypair | null {
  for (const name of PLATFORM_KEYS) {
    const secret = serverEnvSchema[name]
    if (!secret) continue
    let keypair: Keypair
    try {
      keypair = Keypair.fromSecret(secret)
    } catch {
      // The env schema checks it at start; nothing of the value or the error leaves here.
      continue
    }
    if (keypair.publicKey() === address) return keypair
  }
  return null
}

/** True when the key is configured and parses. Nothing of its value leaves here. */
function hasKey(name: (typeof PLATFORM_KEYS)[number]): boolean {
  const secret = serverEnvSchema[name]
  if (!secret) return false
  try {
    Keypair.fromSecret(secret)
    return true
  } catch {
    return false
  }
}

/** True when the settlement resolver key is configured: the excess return can be signed. */
export function hasSettlementResolverKey(): boolean {
  return hasKey("SETTLEMENT_RESOLVER_SECRET_KEY")
}

/**
 * True only when both keys parse: the platform wallet (dispute) and the settlement resolver
 * (resolve). Without them no settlement or time limit starts (FR-029).
 */
export function hasSettlementKeys(): boolean {
  return PLATFORM_KEYS.every(hasKey)
}

/**
 * Why the platform did not send a transaction: `NOT_PLATFORM` (a party's row: a party signs it in
 * their wallet, never the server), `NO_KEY` (no configured key is its signer), `NOT_BUILT` (sent
 * already, ended, or its XDR is gone), `EXPIRED` (past its time bound), `UNEXPECTED_CALL` (not
 * exactly the call asked for: never signed, alerted), or the `ApiError` code of a refusal under the
 * lock of the order (held, changed, already in flight).
 */
export type PlatformRefusal = string

export type PlatformSubmitResult =
  | { readonly outcome: "sent"; readonly result: SubmitResult }
  | { readonly outcome: "refused"; readonly reason: PlatformRefusal }

/** The row's order as the database holds it: its frozen seller and its escrow. */
export type SignedOrder = Order & { readonly escrow: Escrow | null }

/** Whether a decoded call is exactly what the platform may sign for this order. */
export type ExpectedCall = (
  call: ContractCall | null,
  order: SignedOrder
) => boolean

interface PlatformSubmitOptions {
  readonly requestId: string
  /**
   * The call the caller asked Trustless Work to build, checked on the decoded XDR before signing,
   * against the row's order read from the database (never an input).
   */
  readonly isExpected: ExpectedCall
  /** Re-checks the order under its lock, right before the claim. Throws an `ApiError` to refuse. */
  readonly assertOrder: (order: Order) => void
  readonly now?: Date
}

function refused(
  log: Logger,
  transaction: Pick<EscrowTransaction, "orderId" | "txHash">,
  reason: PlatformRefusal
): PlatformSubmitResult {
  log.warn("platform_tx.refused", {
    orderId: transaction.orderId,
    txHash: transaction.txHash,
    reason,
  })
  return { outcome: "refused", reason }
}

/**
 * Signs a platform row with its server key and sends it through the parties' own write-ahead claim
 * and send (`claimAndSend`, FR-032): one `SUBMITTED` per order, and only the network ends it. Only
 * a `BUILT` row whose signer is a platform key, and only when its XDR is exactly the expected call.
 */
export async function platformSubmit(
  txId: string,
  {
    requestId,
    isExpected,
    assertOrder,
    now = new Date(),
  }: PlatformSubmitOptions
): Promise<PlatformSubmitResult> {
  const log = createLogger({ requestId, action: "platform_tx.submit" })
  const { order, ...transaction } =
    await db.escrowTransaction.findUniqueOrThrow({
      where: { id: txId },
      include: { order: { include: { escrow: true } } },
    })
  const { orderId, txHash, signerAddress, unsignedXdr } = transaction
  if (transaction.signerRole !== "PLATFORM") {
    return refused(log, transaction, "NOT_PLATFORM")
  }
  if (transaction.status !== "BUILT" || !unsignedXdr) {
    return refused(log, transaction, "NOT_BUILT")
  }
  const keypair = keypairOf(signerAddress)
  if (!keypair) return refused(log, transaction, "NO_KEY")
  if (now.getTime() >= transaction.expiresAt.getTime()) {
    return refused(log, transaction, "EXPIRED")
  }

  const read = readBuiltXdr(unsignedXdr)
  const isOwnBuild =
    read !== null && read.txHash === txHash && read.source === signerAddress
  if (!isOwnBuild || !isExpected(readInvocation(unsignedXdr), order)) {
    // Once per order: a build that keeps coming back wrong is retried quietly (no alert storm).
    await raiseIntegrityAlert(
      orderId,
      "MONEY_MISMATCH",
      { txHash: null, reason: "PLATFORM_BUILD_UNEXPECTED" },
      { hold: false, requestId }
    )
    return refused(log, transaction, "UNEXPECTED_CALL")
  }

  const envelope = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET)
  envelope.sign(keypair)
  const signedXdr = envelope.toXDR()
  if ("problem" in inspectSignedXdr(signedXdr, transaction, now)) {
    return refused(log, transaction, "UNEXPECTED_CALL")
  }

  try {
    const result = await claimAndSend(
      { orderId, txId, signedXdr, now },
      (claimed) => {
        if (claimed.signerRole !== "PLATFORM") {
          throw new ApiError(403, "ACTOR_NOT_ALLOWED", "Not a platform row")
        }
        // A transaction built before the hold is not sent after it (OD-B20).
        if (claimed.order.holdAt) throw onHoldError()
        if (claimed.status !== "BUILT") {
          throw new ApiError(409, "ALREADY_SUBMITTED", "Already sent")
        }
        assertOrder(claimed.order)
      },
      { requestId },
      log
    )
    return { outcome: "sent", result }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    return refused(log, transaction, error.code)
  }
}

/**
 * F-06 (FR-013, FR-026): the platform wallet may sign only `dispute_escrow(platform, reason)` on the
 * order's own escrow, with the reason of `kind` for this order. Nothing here comes from a request.
 */
export function orderDispute(kind: DisputeKind): ExpectedCall {
  return (call, order) => {
    const wallets = serverEnv.escrow.platformAddresses
    if (!wallets || !order.escrow) return false
    return isPlatformDisputeInvocation(call, {
      contractId: order.escrow.contractId,
      platformAddress: wallets.platform,
      reason: disputeReason(kind, order.id),
    })
  }
}

/**
 * F-06 (FR-014, SC-005): the settlement resolver may sign only the resolve of `amount`, the balance
 * just read from the chain, to the order's frozen seller as the database holds it, on its escrow.
 */
export function orderResolveToSeller(amount: DecimalAmount): ExpectedCall {
  return (call, order) => {
    const wallets = serverEnv.escrow.platformAddresses
    if (!wallets || !order.escrow) return false
    return isResolveToSellerInvocation(call, {
      contractId: order.escrow.contractId,
      resolverAddress: wallets.settlementResolver,
      sellerAddress: order.sellerAddress,
      amount,
    })
  }
}

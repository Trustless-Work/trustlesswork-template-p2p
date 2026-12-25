import "server-only"

import type { Actor } from "@/domain/order"
import {
  type EscrowParties,
  type IntegrityAlertCode,
  isMarkPaidInvocation,
  isPartyDisputeVerified,
  isReleaseInvocation,
  isReleaseVerified,
  type SignerRole,
  type VerifiedStep,
} from "@/domain/outside-action"
import { type EscrowTransaction, Prisma } from "@/generated/prisma/client"
import type { EscrowAction } from "@/generated/prisma/enums"
import { writeAuditLog } from "@/lib/api/audit-log"
import { db } from "@/lib/db"
import { actorRoleOf } from "@/lib/db/actor-role"
import { createLogger, describeError, type Logger } from "@/lib/logger"
import { readLandedInvocation } from "@/lib/stellar-network"
import { trustlessWork } from "@/lib/trustless-work/client"
import type { StellarContractAddress } from "@/types"

import { ALERT, lockOrder } from "./hold"
import { setHold } from "./order-transitions"

/** What the chain showed. Never amounts typed by people, bodies or XDR (data-model). */
export interface IntegrityFacts {
  readonly txHash: string | null
  readonly eventKind?: string
  readonly signerRole?: SignerRole
  readonly contractId?: string
  /** A stable code, such as the mismatch of `movementsOf`. */
  readonly reason?: string
}

interface AlertOptions {
  readonly hold: boolean
  readonly requestId: string
}

export interface AlertResult {
  /** False when this fact was already alerted: nothing was written. */
  readonly isNew: boolean
  readonly isHeld: boolean
}

/** One fact, one alert: the same transaction read again, by webhook or tick, writes nothing. */
function factOf(code: IntegrityAlertCode, facts: IntegrityFacts): string {
  return [code, facts.txHash ?? "-", facts.reason ?? "-"].join(":")
}

/**
 * T044: an integrity alert in the audit log, plus the hold when `hold` (`OD-B19`), in one DB
 * transaction under the lock of the order. The first holding alert wins. A fact already alerted
 * writes nothing again, also after its hold was lifted. Logs `integrity.alert` with `alert: true`.
 */
export async function raiseIntegrityAlert(
  orderId: string,
  code: IntegrityAlertCode,
  facts: IntegrityFacts,
  { hold, requestId }: AlertOptions
): Promise<AlertResult> {
  const fact = factOf(code, facts)
  const result = await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId)
    if (!order) throw new Error("An integrity alert needs its order")
    const seen = await tx.auditLog.findFirst({
      where: {
        action: ALERT,
        entityType: "Order",
        entityId: orderId,
        metadata: { path: ["fact"], equals: fact },
      },
      select: { id: true },
    })
    if (seen) return { isNew: false, isHeld: order.holdAt !== null }

    await writeAuditLog(
      {
        requestId,
        action: ALERT,
        entityType: "Order",
        entityId: orderId,
        actor: { role: "platform", id: null },
        outcome: "ERROR",
        errorCode: code,
        metadata: { fact, hold, ...facts },
      },
      tx
    )
    if (hold && order.holdAt === null) {
      await setHold(tx, orderId, code)
      return { isNew: true, isHeld: true }
    }
    return { isNew: true, isHeld: order.holdAt !== null }
  })
  if (result.isNew) {
    createLogger({ requestId, action: "integrity.alert" }).error(
      "integrity.alert",
      {
        alert: true,
        orderId,
        alertCode: code,
        hold,
        isHeld: result.isHeld,
        txHash: facts.txHash,
      }
    )
  }
  return result
}

/** The roles of `SignerRole` that sign as one of the order's actors. */
const ACTOR_OF: Readonly<Record<Exclude<SignerRole, "stranger">, Actor>> = {
  buyer: "buyer",
  seller: "seller",
  arbiter: "arbiter",
  platform: "platform",
  settlementResolver: "platform",
  admin: "platform",
}

export interface AdoptedAction {
  readonly orderId: string
  readonly escrowId: string
  readonly contractId: string
  readonly action: EscrowAction
  readonly signer: {
    readonly role: Exclude<SignerRole, "stranger">
    readonly address: string
  }
  readonly txHash: string
  readonly ledgerSeq: bigint
  /** Ledger close time: when it was sent (research §5). */
  readonly closedAt: Date
  readonly requestId: string
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  )
}

/**
 * T042: an accepted outside action becomes a `CONFIRMED` escrow transaction of its step (data-model),
 * so `confirmEscrowTransaction` runs the same effect. Two adopters at once (webhook and tick) meet on
 * the unique `txHash`: the second re-reads the first's row.
 */
export async function adoptTransaction(
  adopted: AdoptedAction
): Promise<EscrowTransaction> {
  const { orderId, txHash, closedAt } = adopted
  try {
    return await db.escrowTransaction.create({
      data: {
        orderId,
        escrowId: adopted.escrowId,
        contractId: adopted.contractId,
        action: adopted.action,
        status: "CONFIRMED",
        signerRole: actorRoleOf(ACTOR_OF[adopted.signer.role]),
        signerAddress: adopted.signer.address,
        requestedById: null,
        txHash,
        unsignedXdr: null,
        ledgerSeq: adopted.ledgerSeq,
        requestId: adopted.requestId,
        builtAt: closedAt,
        expiresAt: closedAt,
        submittedAt: closedAt,
        confirmedAt: new Date(),
      },
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const existing = await db.escrowTransaction.findUniqueOrThrow({
      where: { txHash },
    })
    if (existing.orderId !== orderId) {
      throw new Error("This transaction belongs to another order")
    }
    return existing
  }
}

/**
 * T043: a party's direct dispute is accepted only when the escrow reads disputed on the chain.
 * False means "not yet" (or never); a read that fails throws, and the caller retries.
 */
export async function verifyPartyDispute(
  contractId: StellarContractAddress,
  signer: SignerRole
): Promise<boolean> {
  if (signer !== "buyer" && signer !== "seller") return false
  const onChain = await trustlessWork().readOnChainEscrow(contractId)
  return isPartyDisputeVerified(onChain, signer)
}

/** What a chain verifier says about an outside step (FR-033). */
export type StepVerification =
  /** The chain shows the step itself: adopt it. */
  | "verified"
  /** A read has not shown it yet, or failed: tried again, never an alert. */
  | "not_yet"
  /** The landed transaction is not that step (another status, milestone, signer…). */
  | "refused"

interface OutsideStepFact {
  readonly txHash: string
  readonly signerRole: SignerRole
  readonly escrow: EscrowParties & {
    readonly contractId: StellarContractAddress
  }
}

/**
 * T003: each step a party can take in a wallet goes to its own chain verifier (G-14, FR-033), which
 * checks the step itself, never the absence of later steps:
 * - a dispute: the escrow reads disputed or resolved (`verifyPartyDispute`);
 * - the notice: its landed call, decoded (`isMarkPaidInvocation`); no state read;
 * - the release: its landed call, then the escrow released with the seller's approval.
 * A Trustless Work read that fails throws, as for the dispute: the caller retries.
 */
export async function verifyOutsideStep(
  step: VerifiedStep,
  { txHash, signerRole, escrow }: OutsideStepFact,
  log: Logger
): Promise<StepVerification> {
  if (step === "DISPUTE") {
    return (await verifyPartyDispute(escrow.contractId, signerRole))
      ? "verified"
      : "not_yet"
  }
  let landed: Awaited<ReturnType<typeof readLandedInvocation>>
  try {
    landed = await readLandedInvocation(txHash)
  } catch (error) {
    log.warn("reconcile.call_unread", { txHash, ...describeError(error) })
    return "not_yet"
  }
  if (step === "MARK_PAID") {
    return isMarkPaidInvocation(landed, escrow) ? "verified" : "refused"
  }
  if (!isReleaseInvocation(landed, escrow)) return "refused"
  const onChain = await trustlessWork().readOnChainEscrow(escrow.contractId)
  return isReleaseVerified(landed, onChain, escrow) ? "verified" : "not_yet"
}

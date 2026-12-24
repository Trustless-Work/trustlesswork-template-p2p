import "server-only"

import { Prisma } from "@/generated/prisma/client"
import type { WebhookStatus } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { clientEnv } from "@/lib/env"
import type { InboxRow } from "@/lib/webhooks/envelope.schema"

/** Types that never need processing (escrow-integration §8, TW-WH-9). */
const NO_ACTION_TYPES = [
  "escrow.funded",
  "escrow.milestone_approved",
  "escrow.ttl_extended",
]

export interface StoredEvent {
  readonly result: "created" | "duplicate"
  readonly status: WebhookStatus
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  )
}

/** The order of a contract: its escrow, or the deploy that predicted it before the escrow exists. */
async function orderIdOf(contractId: string): Promise<string | null> {
  const escrow = await db.escrow.findUnique({
    where: { contractId },
    select: { orderId: true },
  })
  if (escrow) return escrow.orderId

  const deploy = await db.escrowTransaction.findFirst({
    where: { contractId, action: "DEPLOY" },
    select: { orderId: true },
  })
  return deploy?.orderId ?? null
}

/**
 * Stores the envelope once, before the answer (FR-009). An event that needs no processing is
 * stored as ignored, so a retry of it is still a duplicate (FR-011).
 */
export async function storeEvent(row: InboxRow): Promise<StoredEvent> {
  const { ignored, ...columns } = row
  const orderId =
    row.contractId === null ? null : await orderIdOf(row.contractId)
  const needsNothing =
    ignored !== null ||
    orderId === null ||
    row.network !== clientEnv.stellar.network ||
    NO_ACTION_TYPES.includes(row.type)
  const status: WebhookStatus = needsNothing ? "IGNORED" : "RECEIVED"

  try {
    await db.webhookEvent.create({
      data: { ...columns, orderId, status, lastError: ignored },
    })
    return { result: "created", status }
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    return { result: "duplicate", status }
  }
}

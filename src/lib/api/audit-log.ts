import "server-only"

import type { Actor } from "@/domain/order"
import type { AuditOutcome } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { actorRoleOf } from "@/lib/db/actor-role"
import { redactRecord } from "@/lib/redact"

export interface AuditActor {
  /** Null outside an order, where nobody is buyer or seller. */
  readonly role: Actor | null
  /** Null for the platform. */
  readonly id: string | null
}

export interface AuditEntry {
  readonly requestId: string
  readonly action: string
  readonly entityType: string
  readonly entityId: string | null
  readonly actor: AuditActor | null
  readonly outcome: AuditOutcome
  readonly errorCode: string | null
  readonly metadata: Readonly<Record<string, unknown>>
}

export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  const { actor, metadata, ...columns } = entry

  await db.auditLog.create({
    data: {
      ...columns,
      actorRole: actor?.role && actorRoleOf(actor.role),
      actorId: actor?.id,
      metadata:
        Object.keys(metadata).length > 0 ? redactRecord(metadata) : undefined,
    },
  })
}

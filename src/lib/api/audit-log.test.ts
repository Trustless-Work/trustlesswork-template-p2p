import { describe, expect, it, vi } from "vitest"

import { db } from "@/lib/db"

import { writeAuditLog } from "./audit-log"

vi.mock("@/lib/db", () => ({ db: { auditLog: { create: vi.fn() } } }))

const ENTRY = {
  requestId: "request-1",
  action: "evidence.submit",
  entityType: "Evidence",
  entityId: "evidence-1",
  actor: { role: "buyer", id: "user-1" },
  outcome: "SUCCESS",
  errorCode: null,
  metadata: { orderId: "order-1" },
} as const

describe("writeAuditLog", () => {
  it("writes in the transaction it is given (OD-T21)", async () => {
    const tx = { auditLog: { create: vi.fn() } }

    await writeAuditLog(ENTRY, tx as never)

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        requestId: "request-1",
        actorRole: "BUYER",
        metadata: { orderId: "order-1" },
      }),
    })
    expect(db.auditLog.create).not.toHaveBeenCalled()
  })

  it("writes on its own without one", async () => {
    await writeAuditLog(ENTRY)

    expect(db.auditLog.create).toHaveBeenCalledOnce()
  })
})

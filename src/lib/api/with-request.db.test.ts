import { afterEach, describe, expect, it, vi } from "vitest"

import { db } from "@/lib/db"
import { createUser } from "@/lib/db/testing/records"

import { ApiError } from "./api-error"
import { withRequest } from "./with-request"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("withRequest on the database", () => {
  it("a rejected action leaves its audit row, with the id of the logs and no secret", async () => {
    const lines: string[] = []
    vi.spyOn(console, "info").mockImplementation((line) => {
      lines.push(String(line))
    })
    const user = await createUser()
    const handler = withRequest<undefined>(
      { action: "order.cancel", entityType: "Order" },
      (_request, _context, { audit, log }) => {
        const fields = {
          state: "COMPLETED",
          bankReference: "planted",
          signedXdr: "planted",
          nested: { chatMessage: "planted", cookie: "planted" },
        }
        audit.setActor({ role: "buyer", id: user.id })
        audit.setEntity("order-1")
        audit.addMetadata(fields)
        log.info("order.checked", fields)
        throw new ApiError(409, "ORDER_CLOSED", "The order is closed")
      }
    )

    const response = await handler(
      new Request("http://localhost/api/orders/1", { method: "DELETE" }),
      undefined
    )

    const requestId = response.headers.get("x-request-id") ?? ""
    const rows = await db.auditLog.findMany({ where: { requestId } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      action: "order.cancel",
      entityType: "Order",
      entityId: "order-1",
      actorRole: "BUYER",
      actorId: user.id,
      outcome: "REJECTED",
      errorCode: "ORDER_CLOSED",
      metadata: { state: "COMPLETED", bankReference: "[REDACTED]" },
    })
    expect(lines).toHaveLength(3)
    expect(
      lines.map((line) => (JSON.parse(line) as { requestId: string }).requestId)
    ).toEqual([requestId, requestId, requestId])
    expect(JSON.stringify(rows) + lines.join()).not.toContain("planted")
  })
})

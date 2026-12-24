import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "./api-error"
import { type AuditEntry, writeAuditLog } from "./audit-log"
import { withRequest } from "./with-request"

vi.mock("./audit-log", () => ({ writeAuditLog: vi.fn() }))

const audited = vi.mocked(writeAuditLog)
const OPTIONS = { action: "offer.create", entityType: "Offer" }
let lines: string[]

beforeEach(() => {
  lines = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line) => {
      lines.push(String(line))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  audited.mockReset()
})

function send(
  handler: Parameters<typeof withRequest<undefined>>[1],
  method = "POST"
): Promise<Response> {
  return withRequest(OPTIONS, handler)(
    new Request("http://localhost/api/offers?token=planted", {
      method,
      headers: { "x-request-id": "forged" },
    }),
    undefined
  )
}

function logged(): Record<string, unknown>[] {
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>)
}

function auditEntry(): AuditEntry | undefined {
  expect(audited).toHaveBeenCalledOnce()
  return audited.mock.calls[0]?.[0]
}

describe("withRequest", () => {
  it("links the response, the logs and the audit entry with its own id", async () => {
    let scopeId = ""
    const response = await send((_request, _context, { requestId, audit }) => {
      scopeId = requestId
      audit.setActor({ role: "seller", id: "user-1" })
      audit.setEntity("offer-1")
      audit.addMetadata({ direction: "SELL" })
      audit.addMetadata({ fiatCurrency: "EUR" })
      return Response.json({ id: "offer-1" }, { status: 201 })
    })

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ id: "offer-1" })
    expect(scopeId).toMatch(/^[0-9a-f-]{36}$/)
    expect(response.headers.get("x-request-id")).toBe(scopeId)
    expect(logged()).toMatchObject([
      {
        event: "request.start",
        requestId: scopeId,
        method: "POST",
        path: "/api/offers",
      },
      {
        event: "request.end",
        requestId: scopeId,
        status: 201,
        durationMs: expect.any(Number),
      },
    ])
    expect(auditEntry()).toEqual({
      ...OPTIONS,
      requestId: scopeId,
      entityId: "offer-1",
      actor: { role: "seller", id: "user-1" },
      outcome: "SUCCESS",
      errorCode: null,
      metadata: { direction: "SELL", fiatCurrency: "EUR" },
    })
    expect(lines.join()).not.toMatch(/planted|forged/)
  })

  it.each([
    [409, "REJECTED"],
    [502, "ERROR"],
  ])("returns and audits an expected %i as %s", async (status, outcome) => {
    const response = await send(() => {
      throw new ApiError(status, "OFFER_CLOSED", "The offer is closed", {
        cause: new Error("planted upstream detail"),
      })
    })

    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({
      code: "OFFER_CLOSED",
      message: "The offer is closed",
      requestId: response.headers.get("x-request-id"),
    })
    expect(auditEntry()).toMatchObject({ outcome, errorCode: "OFFER_CLOSED" })
    expect(lines.join()).toContain("request.error_cause")
    expect(lines.join()).not.toContain("planted")
  })

  it("hides an unexpected error from the caller and the logs", async () => {
    const response = await send(() => {
      throw new Error("planted internal detail")
    })
    const text = await response.text()

    expect(response.status).toBe(500)
    expect(JSON.parse(text)).toMatchObject({ code: "INTERNAL_ERROR" })
    expect(auditEntry()).toMatchObject({
      outcome: "ERROR",
      errorCode: "INTERNAL_ERROR",
    })
    expect(lines.join()).toContain("request.unexpected_error")
    expect(text + lines.join()).not.toContain("planted")
  })

  it("audits an error response the handler returned", async () => {
    await send(() => new Response(null, { status: 403 }))

    expect(auditEntry()).toMatchObject({
      outcome: "REJECTED",
      errorCode: "HTTP_403",
    })
  })

  it.each([
    ["GET", 0],
    ["PUT", 1],
    ["PATCH", 1],
    ["DELETE", 1],
  ])("%s writes %i audit entries", async (method, entries) => {
    const response = await send(
      () => new Response(null, { status: 204 }),
      method
    )

    expect(response.headers.has("x-request-id")).toBe(true)
    expect(audited).toHaveBeenCalledTimes(entries)
  })

  describe("an entry already written in the transaction (OD-T21)", () => {
    it("writes no second entry for a success", async () => {
      const response = await send((_request, _context, { audit }) => {
        audit.recordedInTransaction()
        return Response.json({ id: "evidence-1" }, { status: 201 })
      })

      expect(response.status).toBe(201)
      expect(audited).not.toHaveBeenCalled()
    })

    it.each([
      [
        "a rejection",
        new ApiError(409, "ORDER_STATE_NOT_ALLOWED", "No"),
        "REJECTED",
      ],
      ["an error", new Error("lost connection"), "ERROR"],
    ])("still writes %s that comes after it", async (_, error, outcome) => {
      await send((_request, _context, { audit }) => {
        audit.recordedInTransaction()
        throw error
      })

      expect(auditEntry()).toMatchObject({ outcome })
    })

    it("still writes an error response returned after it", async () => {
      await send((_request, _context, { audit }) => {
        audit.recordedInTransaction()
        return new Response(null, { status: 500 })
      })

      expect(auditEntry()).toMatchObject({ outcome: "ERROR" })
    })
  })

  describe("a route whose own record replaces the entry", () => {
    it.each([
      ["a success", () => new Response(null, { status: 204 })],
      ["a refusal", () => new Response(null, { status: 401 })],
      [
        "a thrown rejection",
        () => {
          throw new ApiError(413, "FILE_TOO_LARGE", "Too large")
        },
      ],
      [
        "an error",
        () => {
          throw new Error("lost connection")
        },
      ],
    ])("writes no entry for %s, and still logs it", async (_, handler) => {
      const response = await withRequest({ ...OPTIONS, audit: false }, handler)(
        new Request("http://localhost/api/hook", { method: "POST" }),
        undefined
      )

      expect(audited).not.toHaveBeenCalled()
      expect(logged()).toContainEqual(
        expect.objectContaining({
          event: "request.end",
          status: response.status,
        })
      )
    })
  })

  it("keeps the real result when the audit entry cannot be written", async () => {
    audited.mockRejectedValue(new Error("planted connection string"))

    const response = await send(() => Response.json({ ok: true }))

    expect(response.status).toBe(200)
    expect(logged()).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "audit.write_failed",
        requestId: response.headers.get("x-request-id"),
      })
    )
    expect(lines.join()).not.toContain("planted")
  })

  it("keeps cookies and redirects", async () => {
    const redirect = await send(() => Response.redirect("http://localhost/x"))
    const cookies = await send(() => {
      const response = new Response(null)
      response.headers.append("set-cookie", "a=1")
      response.headers.append("set-cookie", "b=2")
      return response
    })

    expect(redirect.headers.get("location")).toBe("http://localhost/x")
    expect(redirect.headers.has("x-request-id")).toBe(true)
    expect(cookies.headers.getSetCookie()).toEqual(["a=1", "b=2"])
  })
})

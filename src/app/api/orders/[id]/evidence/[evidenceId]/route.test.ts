import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { openEvidenceFile } from "@/server/evidence"

import { GET } from "./route"

vi.mock("@/lib/api/audit-log", () => ({ writeAuditLog: vi.fn() }))
vi.mock("@/lib/auth/session", () => ({
  requireSession: vi.fn().mockResolvedValue({ userId: "user-1" }),
}))
vi.mock("@/server/evidence", () => ({ openEvidenceFile: vi.fn() }))

const ORDER_ID = "019b0000-0000-7000-8000-000000000001"
const EVIDENCE_ID = "019b0000-0000-7000-8000-000000000002"
const BYTES = new Uint8Array([1, 2, 3, 4, 5])

function serve(name: string, mimeType: string) {
  vi.mocked(openEvidenceFile).mockResolvedValue({
    body: new Response(BYTES).body as ReadableStream<Uint8Array>,
    name,
    mimeType,
    sizeBytes: BYTES.length,
  })
  return GET(
    new NextRequest(
      `http://localhost:3000/api/orders/${ORDER_ID}/evidence/${EVIDENCE_ID}`
    ),
    { params: Promise.resolve({ id: ORDER_ID, evidenceId: EVIDENCE_ID }) }
  )
}

beforeEach(() => {
  vi.mocked(openEvidenceFile).mockReset()
})

describe("GET a file (FR-020, FR-021)", () => {
  it("shows an image inline with the headers of the contract", async () => {
    const response = await serve("receipt.png", "image/png")

    expect(response.status).toBe(200)
    expect(Object.fromEntries(response.headers)).toEqual({
      "content-type": "image/png",
      "content-length": "5",
      "content-disposition": `inline; filename="receipt.png"; filename*=UTF-8''receipt.png`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      "cache-control": "private, no-store",
      "x-request-id": expect.any(String),
    })
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES)
  })

  it.each(["image/jpeg", "image/webp"])("shows %s inline", async (type) => {
    const response = await serve("a", type)

    expect(response.headers.get("content-disposition")).toMatch(/^inline;/)
  })

  it("downloads a PDF, with a non-ASCII name encoded", async () => {
    const response = await serve("comprobante ñ.pdf", "application/pdf")

    expect(response.headers.get("content-type")).toBe("application/pdf")
    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="comprobante _.pdf"; filename*=UTF-8''comprobante%20%C3%B1.pdf`
    )
  })

  it("asks the service with the ids of the path", async () => {
    await serve("a.png", "image/png")

    expect(openEvidenceFile).toHaveBeenCalledWith(
      { userId: "user-1" },
      ORDER_ID,
      EVIDENCE_ID,
      expect.objectContaining({ requestId: expect.any(String) })
    )
  })
})

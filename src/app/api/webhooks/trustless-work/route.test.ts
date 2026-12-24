import { randomBytes } from "node:crypto"

import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { sign } from "@/lib/webhooks/standard-webhooks"

vi.mock("@/lib/api/audit-log", () => ({ writeAuditLog: vi.fn() }))
const storeEvent = vi.fn()
const processEvent = vi.fn()
vi.mock("@/server/webhook-inbox", () => ({ storeEvent, processEvent }))
const reconcileOrder = vi.fn()
vi.mock("@/server/reconciliation", () => ({ reconcileOrder }))
/** `after` keeps its callbacks here: the answer is sent before any of them runs. */
const scheduled: (() => Promise<void>)[] = []
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (callback: () => Promise<void>) => {
    scheduled.push(callback)
  },
}))

const SECRET = `whsec_${randomBytes(24).toString("base64")}`
const OTHER_SECRET = `whsec_${randomBytes(24).toString("base64")}`
const URL = "http://localhost:3000/api/webhooks/trustless-work"
const CONTRACT = "CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3"
const MARKER = "body-marker-never-logged"

type Post = (request: NextRequest, context: unknown) => Promise<Response>
let POST: Post
let logged: string[]

const now = () => String(Math.floor(Date.now() / 1000))

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt_route_1",
    type: "escrow.deposited",
    timestamp: "2026-12-24T10:00:00.000Z",
    data: {
      network: "testnet",
      contractId: CONTRACT,
      txHash: "b".repeat(64),
      ledgerSeq: 1,
      txIndex: 0,
      eventIndex: 0,
      escrow: { note: MARKER },
    },
    ...overrides,
  }
}

interface Delivery {
  body?: string | Uint8Array
  id?: string
  timestamp?: string
  secret?: string
  signature?: string
  headers?: Record<string, string>
}

function deliver({
  body = JSON.stringify(envelope()),
  id = "evt_route_1",
  timestamp = now(),
  secret = SECRET,
  signature,
  headers = {},
}: Delivery = {}) {
  const bytes: Uint8Array<ArrayBuffer> =
    typeof body === "string"
      ? new TextEncoder().encode(body)
      : new Uint8Array(body)
  const v1 = `v1,${sign(secret, id, timestamp, bytes).toString("base64")}`
  const request = new NextRequest(URL, {
    method: "POST",
    // Another site's origin: the signature, not the origin, authenticates.
    headers: {
      origin: "https://trustlesswork.example",
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": signature ?? v1,
      ...headers,
    },
    body: bytes,
  })
  return POST(request, { params: Promise.resolve({}) })
}

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv("TRUSTLESS_WORK_WEBHOOK_SECRET", SECRET)
  storeEvent.mockReset().mockResolvedValue({
    result: "created",
    status: "RECEIVED",
  })
  processEvent.mockReset().mockResolvedValue("processed")
  scheduled.length = 0
  logged = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => {
      logged.push(line)
    })
  }
  ;({ POST } = (await import("./route")) as { POST: Post })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function audited() {
  const { writeAuditLog } = await import("@/lib/api/audit-log")
  return vi.mocked(writeAuditLog)
}

/** A refusal stores nothing at all, not even an audit row (FR-007): the log line is the record. */
async function expectRefused(response: Response, status: number) {
  expect(response.status).toBe(status)
  expect(await response.text()).toBe("")
  expect(storeEvent).not.toHaveBeenCalled()
  expect(await audited()).not.toHaveBeenCalled()
}

describe("POST /api/webhooks/trustless-work", () => {
  it("stores a signed event and answers 204 with no body", async () => {
    const response = await deliver()

    expect(response.status).toBe(204)
    expect(await response.text()).toBe("")
    expect(storeEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "evt_route_1",
        type: "escrow.deposited",
        contractId: CONTRACT,
        ignored: null,
      })
    )
  })

  it("answers 200 to a duplicate", async () => {
    storeEvent.mockResolvedValue({ result: "duplicate", status: "RECEIVED" })

    expect((await deliver()).status).toBe(200)
    expect(scheduled).toHaveLength(0)
  })

  it("processes a new event after the answer, with the reconciliation (T010)", async () => {
    let finish = () => {}
    processEvent.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )

    const response = await deliver()

    // Answered while nothing has run yet: the answer never waits for processing.
    expect(response.status).toBe(204)
    expect(processEvent).not.toHaveBeenCalled()
    expect(scheduled).toHaveLength(1)

    const running = scheduled[0]?.()
    expect(processEvent).toHaveBeenCalledExactlyOnceWith("evt_route_1", {
      requestId: response.headers.get("x-request-id"),
      reconcile: reconcileOrder,
    })
    finish()
    await running
  })

  it.each([
    ["an ignored event", { result: "created", status: "IGNORED" }],
    ["a duplicate", { result: "duplicate", status: "RECEIVED" }],
  ])("schedules no processing for %s", async (_, stored) => {
    storeEvent.mockResolvedValue(stored)

    await deliver()

    expect(scheduled).toHaveLength(0)
  })

  it("logs a processing error without its message, leaving the event for the scheduler", async () => {
    processEvent.mockRejectedValue(new Error("planted connection string"))

    await deliver()
    await scheduled[0]?.()

    expect(logged.join("\n")).toContain('"event":"webhook.process_error"')
    expect(logged.join("\n")).not.toContain("planted")
  })

  it("answers 503 and stores nothing when no secret is configured", async () => {
    vi.resetModules()
    vi.stubEnv("TRUSTLESS_WORK_WEBHOOK_SECRET", "")
    ;({ POST } = (await import("./route")) as { POST: Post })

    await expectRefused(await deliver(), 503)
  })

  it("refuses a delivery signed with another secret", async () => {
    await expectRefused(await deliver({ secret: OTHER_SECRET }), 401)
  })

  it("refuses an altered body", async () => {
    const signedBody = JSON.stringify(envelope())
    const timestamp = now()
    const v1 = `v1,${sign(SECRET, "evt_route_1", timestamp, new TextEncoder().encode(signedBody)).toString("base64")}`

    const response = await deliver({
      body: JSON.stringify(envelope({ type: "escrow.released" })),
      timestamp,
      signature: v1,
    })

    await expectRefused(response, 401)
  })

  it.each([301, -301])(
    "refuses a timestamp %i s off, even when signed",
    async (offset) => {
      const timestamp = String(Math.floor(Date.now() / 1000) + offset)

      await expectRefused(await deliver({ timestamp }), 401)
    }
  )

  it.each(["webhook-id", "webhook-timestamp", "webhook-signature"])(
    "refuses a delivery without %s",
    async (header) => {
      await expectRefused(await deliver({ headers: { [header]: "" } }), 401)
    }
  )

  it("refuses a body over 64 KiB by its content-length, before reading it", async () => {
    const response = await deliver({
      body: "{}",
      headers: { "content-length": "65537" },
    })

    await expectRefused(response, 413)
  })

  it("refuses a body over 64 KiB that does not announce its size", async () => {
    const big = JSON.stringify(envelope({ padding: "x".repeat(65_536) }))
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big))
        controller.close()
      },
    })
    const request = new NextRequest(
      new Request(URL, {
        method: "POST",
        headers: {
          "webhook-id": "evt_route_1",
          "webhook-timestamp": now(),
          "webhook-signature": "v1,x",
        },
        body: stream,
        duplex: "half",
      } as RequestInit)
    )
    expect(request.headers.get("content-length")).toBeNull()

    await expectRefused(
      await POST(request, { params: Promise.resolve({}) }),
      413
    )
  })

  it.each([
    ["not JSON", "not json"],
    ["a JSON array", "[1,2]"],
    ["JSON null", "null"],
  ])("refuses an authentic body that is %s with 400", async (_case, body) => {
    await expectRefused(await deliver({ body }), 400)
  })

  it("stores an authentic unknown type as ignored, with 204", async () => {
    const body = JSON.stringify(envelope({ type: "escrow.brand_new" }))

    expect((await deliver({ body })).status).toBe(204)
    expect(storeEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "escrow.brand_new",
        ignored: "UNKNOWN_TYPE",
      })
    )
  })

  it("writes no audit row for an accepted delivery: the inbox row is its record", async () => {
    expect((await deliver()).status).toBe(204)
    expect(await audited()).not.toHaveBeenCalled()
  })

  it("receives a known event whose numbers come as strings, with a warning naming them", async () => {
    const body = envelope()
    const response = await deliver({
      body: JSON.stringify({
        ...body,
        data: { ...body.data, ledgerSeq: "6416166", txIndex: "2" },
      }),
    })

    expect(response.status).toBe(204)
    expect(storeEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        ledgerSeq: BigInt(6416166),
        txIndex: 2,
        ignored: null,
      })
    )
    const warning = logged
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((line) => line.event === "webhook.odd_fields")
    expect(warning).toMatchObject({
      level: "warn",
      eventId: "evt_route_1",
      fields: ["ledgerSeq", "txIndex"],
    })
    expect(JSON.stringify(warning)).not.toContain("6416166")
  })

  it("stores an authentic body of an unexpected shape as ignored, with 204", async () => {
    const response = await deliver({ body: JSON.stringify({ hello: MARKER }) })

    expect(response.status).toBe(204)
    expect(storeEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "unknown", ignored: "UNEXPECTED_SHAPE" })
    )
    expect(logged.join("\n")).toContain('"event":"webhook.unexpected_shape"')
  })

  it("answers 204 without storing a signed id longer than its column", async () => {
    const id = "e".repeat(81)

    const response = await deliver({
      id,
      body: JSON.stringify(envelope({ id })),
    })

    expect(response.status).toBe(204)
    expect(storeEvent).not.toHaveBeenCalled()
  })

  it("never logs the body, the signature or the secret", async () => {
    const signature = `v1,${randomBytes(32).toString("base64")}`
    await deliver({ signature })
    await deliver()
    await deliver({ body: JSON.stringify({ hello: MARKER }) })

    const lines = logged.join("\n")
    expect(lines).toContain('"step":"signature"')
    expect(lines).not.toContain(MARKER)
    expect(lines).not.toContain(signature.slice(3))
    expect(lines).not.toContain(SECRET.slice(6))
    expect(lines).not.toMatch(/webhook-signature|v1,/)
  })

  it("answers well under a second (TW-WH-7: 15 s)", async () => {
    const startedAt = performance.now()
    await deliver()

    expect(performance.now() - startedAt).toBeLessThan(1000)
  })
})

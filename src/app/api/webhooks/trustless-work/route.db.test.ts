import { randomBytes } from "node:crypto"

import { StrKey } from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"
import { sign } from "@/lib/webhooks/standard-webhooks"

/** `after` outside a running server: kept, so the answer is checked before any processing. */
const scheduled: (() => Promise<void>)[] = []
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (callback: () => Promise<void>) => {
    scheduled.push(callback)
  },
}))

const SECRET = `whsec_${randomBytes(24).toString("base64")}`
const URL = "http://localhost:3000/api/webhooks/trustless-work"
const MARKER = "escrow-copy-marker"

type Post = (request: NextRequest, context: unknown) => Promise<Response>
let POST: Post
let contractId: string
let orderId: string

function deliver(body: Record<string, unknown>) {
  const id = String(body.id)
  const bytes = new TextEncoder().encode(JSON.stringify(body))
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = sign(SECRET, id, timestamp, bytes).toString("base64")
  return POST(
    new NextRequest(URL, {
      method: "POST",
      headers: {
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${signature}`,
      },
      body: bytes,
    }),
    { params: Promise.resolve({}) }
  )
}

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    id: `evt_${randomBytes(8).toString("hex")}`,
    type: "escrow.deposited",
    timestamp: "2026-12-24T10:00:00.000Z",
    data: {
      network: "testnet",
      contractId,
      platformId: "platform",
      rawKind: "tw_fund",
      sourceType: "deposit",
      txHash: randomBytes(32).toString("hex"),
      ledgerSeq: 6416166,
      txIndex: 2,
      eventIndex: 1,
      // A large escrow copy: never stored (OD-T20).
      escrow: { note: MARKER, padding: "p".repeat(20_000), balance: 1.7340267 },
    },
    ...overrides,
  }
}

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv("TRUSTLESS_WORK_WEBHOOK_SECRET", SECRET)
  vi.spyOn(console, "info").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  ;({ POST } = (await import("./route")) as { POST: Post })

  const order = await createOrder()
  orderId = order.id
  contractId = StrKey.encodeContract(randomBytes(32))
  await db.escrow.create({
    data: {
      orderId,
      contractId,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("POST /api/webhooks/trustless-work, with the database", () => {
  it("stores the event before answering, ready for processing", async () => {
    const body = envelope()

    const response = await deliver(body)

    expect(response.status).toBe(204)
    expect(
      await db.webhookEvent.findUniqueOrThrow({ where: { id: body.id } })
    ).toMatchObject({
      type: "escrow.deposited",
      orderId,
      contractId,
      status: "RECEIVED",
      attempts: 0,
      processedAt: null,
    })
  })

  it("turns the same event sent twice into one row", async () => {
    const body = envelope()

    expect((await deliver(body)).status).toBe(204)
    expect((await deliver(body)).status).toBe(200)
    expect(await db.webhookEvent.count({ where: { id: body.id } })).toBe(1)
  })

  it("never stores data.escrow, even when large (OD-T20)", async () => {
    const body = envelope()
    await deliver(body)

    const [stored] = await db.$queryRaw<Record<string, unknown>[]>`
      SELECT * FROM "WebhookEvent" WHERE id = ${body.id}`
    expect(
      JSON.stringify(stored, (_key, value: unknown) =>
        typeof value === "bigint" ? String(value) : value
      )
    ).not.toMatch(new RegExp(`${MARKER}|padding|balance|platform|tw_fund`))
  })

  it.each([
    [
      "of an unknown contract",
      () =>
        envelope({
          data: {
            ...envelope().data,
            contractId: StrKey.encodeContract(randomBytes(32)),
          },
        }),
      null,
    ],
    [
      "of an unknown type",
      () => envelope({ type: "escrow.brand_new" }),
      "UNKNOWN_TYPE",
    ],
    ["escrow.funded", () => envelope({ type: "escrow.funded" }), null],
  ])(
    "answers 204 and stores an event %s as ignored",
    async (_case, make, lastError) => {
      const body = make()

      expect((await deliver(body)).status).toBe(204)
      expect(
        await db.webhookEvent.findUniqueOrThrow({
          where: { id: String(body.id) },
        })
      ).toMatchObject({ status: "IGNORED", lastError })
    }
  )

  describe("a refused delivery writes nothing at all (FR-007)", () => {
    const counts = async () => ({
      audit: await db.auditLog.count(),
      inbox: await db.webhookEvent.count(),
    })

    function send(
      body: string,
      headersFor: (
        id: string,
        ts: string,
        bytes: Uint8Array
      ) => Record<string, string>
    ) {
      const id = `evt_${randomBytes(8).toString("hex")}`
      const timestamp = String(Math.floor(Date.now() / 1000))
      const bytes = new TextEncoder().encode(body)
      return POST(
        new NextRequest(URL, {
          method: "POST",
          headers: headersFor(id, timestamp, bytes),
          body: bytes,
        }),
        { params: Promise.resolve({}) }
      )
    }
    const signed = (id: string, ts: string, bytes: Uint8Array) => ({
      "webhook-id": id,
      "webhook-timestamp": ts,
      "webhook-signature": `v1,${sign(SECRET, id, ts, bytes).toString("base64")}`,
    })

    it.each([
      [
        "a forged signature",
        401,
        JSON.stringify(envelope()),
        (id: string, ts: string) => ({
          "webhook-id": id,
          "webhook-timestamp": ts,
          "webhook-signature": `v1,${randomBytes(32).toString("base64")}`,
        }),
      ],
      [
        "a stale timestamp",
        401,
        JSON.stringify(envelope()),
        (id: string, ts: string, bytes: Uint8Array) =>
          signed(id, String(Number(ts) - 301), bytes),
      ],
      ["missing headers", 401, JSON.stringify(envelope()), () => ({})],
      ["a body over 64 KiB", 413, "x".repeat(65_537), signed],
      ["an authentic body that is not JSON", 400, "not json", signed],
    ])("%s: %i", async (_case, status, body, headers) => {
      const before = await counts()

      expect((await send(body, headers)).status).toBe(status)
      expect(await counts()).toEqual(before)
    })

    it("no secret configured: 503", async () => {
      vi.resetModules()
      vi.stubEnv("TRUSTLESS_WORK_WEBHOOK_SECRET", "")
      ;({ POST } = (await import("./route")) as { POST: Post })
      const before = await counts()

      expect((await send(JSON.stringify(envelope()), signed)).status).toBe(503)
      expect(await counts()).toEqual(before)
    })

    it("an accepted one writes its inbox row and no audit row", async () => {
      const before = await counts()

      expect((await deliver(envelope())).status).toBe(204)
      expect(await counts()).toEqual({ ...before, inbox: before.inbox + 1 })
    })
  })

  describe("an authentic event is always storable", () => {
    const stored = (body: { id: string }) =>
      db.webhookEvent.findUniqueOrThrow({ where: { id: body.id } })
    const withData = (data: Record<string, unknown>) =>
      envelope({ data: { ...envelope().data, contractId, ...data } })

    it("keeps numbers at the edge of their columns, also as strings", async () => {
      const body = withData({
        ledgerSeq: "9223372036854775807",
        txIndex: 2_147_483_647,
        eventIndex: "2147483647",
      })

      expect((await deliver(body)).status).toBe(204)
      expect(await stored(body)).toMatchObject({
        status: "RECEIVED",
        ledgerSeq: BigInt("9223372036854775807"),
        txIndex: 2_147_483_647,
        eventIndex: 2_147_483_647,
      })
    })

    it("receives a known event whose numbers are past their columns, keeping them null", async () => {
      const body = withData({
        ledgerSeq: "9223372036854775808",
        txIndex: 2_147_483_648,
        eventIndex: 1e300,
      })

      expect((await deliver(body)).status).toBe(204)
      expect(await stored(body)).toMatchObject({
        status: "RECEIVED",
        orderId,
        ledgerSeq: null,
        txIndex: null,
        eventIndex: null,
      })
    })

    it.each([
      ["type", () => envelope({ type: "escrow.\u0000deposited" })],
      ["network", () => withData({ network: "test\u0000net" })],
      ["contractId", () => withData({ contractId: `${"C".repeat(10)}\u0000` })],
    ])(
      "stores a NUL character in %s as an unexpected shape, not a 500",
      async (_, make) => {
        const body = make()

        expect((await deliver(body)).status).toBe(204)
        expect(await stored(body)).toMatchObject({
          status: "IGNORED",
          lastError: "UNEXPECTED_SHAPE",
        })
      }
    )
  })

  it("answers in well under a second with the real insert (TW-WH-7)", async () => {
    const startedAt = performance.now()
    const response = await deliver(envelope())

    expect(response.status).toBe(204)
    expect(performance.now() - startedAt).toBeLessThan(1000)
  })
})

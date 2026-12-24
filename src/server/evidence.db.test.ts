import { HeadObjectCommand, NotFound } from "@aws-sdk/client-s3"
import { NextRequest } from "next/server"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { GET, POST } from "@/app/api/orders/[id]/evidence/route"
import type { EvidenceContext } from "@/domain/evidence"
import type { Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import {
  createDispute,
  createEvidence,
  createOrder,
  createTransition,
} from "@/lib/db/testing/records"
import { serverEnv } from "@/lib/env/server"
import { getObject } from "@/lib/storage"
import {
  ensureTestBucket,
  testStorageClient,
} from "@/lib/storage/testing/bucket"

import type { EvidenceItem, EvidenceList } from "./evidence"

const control = vi.hoisted(() => ({
  failPut: false,
  failRemove: false,
  failAuditInTransaction: false,
  afterPut: null as null | (() => Promise<void>),
  keys: [] as string[],
}))

vi.mock("@/lib/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage")>()
  const down = () =>
    new actual.StorageUnavailableError({ cause: new Error("planted down") })
  return {
    ...actual,
    putObject: vi.fn(async (bytes: Uint8Array, type: string) => {
      if (control.failPut) throw down()
      const key = await actual.putObject(bytes, type)
      control.keys.push(key)
      await control.afterPut?.()
      return key
    }),
    removeObject: vi.fn(async (key: string) => {
      if (control.failRemove) throw down()
      return actual.removeObject(key)
    }),
  }
})

// Only the entry written in the transaction of the evidence (a second argument) can fail.
vi.mock("@/lib/api/audit-log", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/audit-log")>()
  return {
    ...actual,
    writeAuditLog: vi.fn(
      async (...args: Parameters<typeof actual.writeAuditLog>) => {
        if (control.failAuditInTransaction && args[1]) {
          throw new Error("planted audit failure")
        }
        return actual.writeAuditLog(...args)
      }
    ),
  }
})

const storage = await import("@/lib/storage")

interface Person {
  userId: string
  token: string
  address: string
}

const ORIGIN = "http://localhost:3000"
const PNG = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  ...new TextEncoder().encode("IHDR"),
  ...new Array<number>(17).fill(0),
  0,
  0,
  0,
  0,
  ...new TextEncoder().encode("IEND"),
  0xae,
  0x42,
  0x60,
  0x82,
])

beforeAll(ensureTestBucket, 40_000)

afterEach(() => {
  Object.assign(control, {
    failPut: false,
    failRemove: false,
    failAuditInTransaction: false,
    afterPut: null,
    keys: [],
  })
  vi.restoreAllMocks()
  vi.mocked(storage.removeObject).mockClear()
})

async function newPerson(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token, address: session.walletAddress }
}

/** An order between two people with sessions, in this state. */
async function orderIn(
  state: Order["state"],
  dispute: "open" | "decided" | "none" = state === "IN_DISPUTE"
    ? "open"
    : "none"
) {
  const [buyer, seller] = [await newPerson(), await newPerson()]
  const order = await createOrder({
    state,
    buyerId: buyer.userId,
    sellerId: seller.userId,
    buyerAddress: buyer.address,
    sellerAddress: seller.address,
  })
  if (state === "IN_DISPUTE") {
    await createTransition(order, { sequence: 1, toState: "IN_DISPUTE" })
  }
  if (dispute !== "none") {
    await createDispute(order, {
      ...(dispute === "decided" && {
        decision: "BUYER",
        decidedAt: new Date(),
      }),
    })
  }
  return { order, buyer, seller }
}

const at = (id: string) => ({ params: Promise.resolve({ id }) })

function fileBody(
  name = "receipt.png",
  bytes: Uint8Array<ArrayBuffer> = PNG
): FormData {
  const form = new FormData()
  form.append("file", new File([bytes], name, { type: "image/png" }))
  return form
}

function submit(
  person: Person,
  order: Pick<Order, "id">,
  context: EvidenceContext | string,
  body: FormData | Record<string, unknown> = fileBody()
) {
  const isForm = body instanceof FormData
  const request = new NextRequest(
    `${ORIGIN}/api/orders/${order.id}/evidence?context=${context}`,
    {
      method: "POST",
      headers: {
        origin: ORIGIN,
        cookie: `p2p_session=${person.token}`,
        ...(!isForm && { "content-type": "application/json" }),
      },
      body: isForm ? body : JSON.stringify(body),
    }
  )
  return POST(request, at(order.id))
}

async function list(person: Person, order: Pick<Order, "id">) {
  const request = new NextRequest(`${ORIGIN}/api/orders/${order.id}/evidence`, {
    headers: { cookie: `p2p_session=${person.token}` },
  })
  return GET(request, at(order.id))
}

async function codeOf(response: Response): Promise<[number, string]> {
  const body = (await response.json()) as { code?: string }
  return [response.status, body.code ?? ""]
}

async function exists(key: string): Promise<boolean> {
  try {
    await testStorageClient().send(
      new HeadObjectCommand({ Bucket: serverEnv.storage.bucket, Key: key })
    )
    return true
  } catch (error) {
    if (error instanceof NotFound) return false
    throw error
  }
}

function capturedLogs() {
  const lines: Record<string, unknown>[] = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => {
      lines.push(JSON.parse(line) as Record<string, unknown>)
    })
  }
  return lines
}

describe("submitting evidence (FR-010, FR-011)", () => {
  it("B-5: the buyer adds a receipt file in IN_CUSTODY", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")
    const item = (await response.json()) as EvidenceItem

    expect(response.status).toBe(201)
    expect(item).toMatchObject({
      context: "PAYMENT_RECEIPT",
      kind: "FILE",
      author: { role: "buyer" },
      text: null,
      file: {
        name: "receipt.png",
        mimeType: "image/png",
        sizeBytes: PNG.length,
      },
    })
    const row = await db.evidence.findUniqueOrThrow({ where: { id: item.id } })
    expect(row.storageKey && (await exists(row.storageKey))).toBe(true)
  })

  it("holds no order lock while the file uploads", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")
    control.afterPut = async () => {
      // NOWAIT fails at once if the request held the lock now.
      await db.$transaction(
        (tx) => tx.$queryRaw`
          SELECT "id" FROM "Order" WHERE "id" = ${order.id}::uuid FOR UPDATE NOWAIT`
      )
    }

    expect((await submit(buyer, order, "PAYMENT_RECEIPT")).status).toBe(201)
  })

  it.each([
    [
      "the seller sends a receipt",
      "IN_CUSTODY",
      "none",
      "seller",
      "PAYMENT_RECEIPT",
      403,
      "EVIDENCE_NOT_ALLOWED",
    ],
    [
      "a receipt after the payment is marked",
      "PAYMENT_MARKED",
      "none",
      "buyer",
      "PAYMENT_RECEIPT",
      409,
      "ORDER_STATE_NOT_ALLOWED",
    ],
    [
      "dispute evidence outside a dispute",
      "PAYMENT_MARKED",
      "none",
      "seller",
      "DISPUTE",
      409,
      "ORDER_STATE_NOT_ALLOWED",
    ],
    [
      "dispute evidence after the decision",
      "IN_DISPUTE",
      "decided",
      "buyer",
      "DISPUTE",
      409,
      "ORDER_STATE_NOT_ALLOWED",
    ],
    [
      "dispute evidence without a dispute row",
      "IN_DISPUTE",
      "none",
      "seller",
      "DISPUTE",
      409,
      "ORDER_STATE_NOT_ALLOWED",
    ],
    [
      "a receipt during a dispute",
      "IN_DISPUTE",
      "open",
      "buyer",
      "PAYMENT_RECEIPT",
      409,
      "ORDER_STATE_NOT_ALLOWED",
    ],
    [
      "an unknown context",
      "IN_CUSTODY",
      "none",
      "buyer",
      "OTHER",
      400,
      "VALIDATION_FAILED",
    ],
  ] as const)(
    "refuses %s",
    async (_, state, dispute, who, context, status, code) => {
      const people = await orderIn(state, dispute)

      const response = await submit(people[who], people.order, context)

      expect(await codeOf(response)).toEqual([status, code])
      expect(control.keys).toEqual([])
      expect(
        await db.evidence.count({ where: { orderId: people.order.id } })
      ).toBe(0)
    }
  )

  it.each(["PAYMENT_RECEIPT", "DISPUTE"] as const)(
    "refuses a sixth file in %s before reading it",
    async (context) => {
      const { order, buyer } = await orderIn(
        context === "DISPUTE" ? "IN_DISPUTE" : "IN_CUSTODY"
      )
      const dispute = await db.dispute.findUnique({
        where: { orderId: order.id },
      })
      for (let i = 0; i < 5; i++) {
        await createEvidence(order, { context, disputeId: dispute?.id ?? null })
      }

      const response = await submit(buyer, order, context)

      expect(await codeOf(response)).toEqual([409, "EVIDENCE_LIMIT_REACHED"])
      expect(control.keys).toEqual([])
      // Texts do not count (files only).
      expect(
        (
          await submit(buyer, order, context, {
            kind: "BANK_REFERENCE",
            text: "TRX-1",
          })
        ).status
      ).toBe(201)
    }
  )

  it("a third person cannot tell a foreign order from a missing one, even with a bad body", async () => {
    const { order } = await orderIn("IN_CUSTODY")
    const stranger = await newPerson()
    const huge = fileBody("x.exe", new Uint8Array(11 * 1024 * 1024))

    const answers = [
      await codeOf(await submit(stranger, order, "PAYMENT_RECEIPT", huge)),
      await codeOf(await submit(stranger, order, "OTHER", { kind: "NOTE" })),
      await codeOf(
        await submit(
          stranger,
          { id: "019b0000-0000-7000-8000-000000000000" },
          "PAYMENT_RECEIPT"
        )
      ),
      await codeOf(await list(stranger, order)),
    ]

    expect(answers).toEqual(new Array(4).fill([404, "ORDER_NOT_FOUND"]))
  })

  it("A-1: the arbiter reads a disputed order but never submits", async () => {
    const { order, buyer } = await orderIn("IN_DISPUTE")
    const arbiter = await newPerson()
    vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
      arbiter.address as never
    )
    await submit(buyer, order, "DISPUTE", { kind: "NOTE", text: "I paid" })

    expect(await codeOf(await submit(arbiter, order, "DISPUTE"))).toEqual([
      403,
      "EVIDENCE_NOT_ALLOWED",
    ])
    const listed = (await (await list(arbiter, order)).json()) as EvidenceList
    expect(listed.items).toHaveLength(1)
    expect(listed.canAdd).toEqual([])
    const never = await orderIn("PAYMENT_MARKED")
    expect(await codeOf(await list(arbiter, never.order))).toEqual([
      404,
      "ORDER_NOT_FOUND",
    ])
  })

  it("checks the body in the order of the contract", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")
    const text = (body: Record<string, unknown>) =>
      submit(buyer, order, "PAYMENT_RECEIPT", body)
    const raw = new NextRequest(
      `${ORIGIN}/api/orders/${order.id}/evidence?context=PAYMENT_RECEIPT`,
      {
        method: "POST",
        headers: {
          origin: ORIGIN,
          cookie: `p2p_session=${buyer.token}`,
          "content-type": "text/plain",
        },
        body: "hello",
      }
    )
    const twoFiles = fileBody()
    twoFiles.append("file", new File([PNG], "b.png"))

    expect(await codeOf(await POST(raw, at(order.id)))).toEqual([
      415,
      "UNSUPPORTED_BODY",
    ])
    expect(
      await codeOf(await text({ kind: "NOTE", text: "x".repeat(20_000) }))
    ).toEqual([413, "FILE_TOO_LARGE"])
    expect(
      await codeOf(await text({ kind: "NOTE", text: "not here" }))
    ).toEqual([400, "VALIDATION_FAILED"])
    expect(
      await codeOf(
        await text({ kind: "BANK_REFERENCE", text: "x".repeat(121) })
      )
    ).toEqual([400, "VALIDATION_FAILED"])
    expect(
      await codeOf(await text({ kind: "BANK_REFERENCE", text: " \u200b " }))
    ).toEqual([400, "VALIDATION_FAILED"])
    expect(
      await codeOf(await submit(buyer, order, "PAYMENT_RECEIPT", twoFiles))
    ).toEqual([400, "FILE_MISSING"])
    expect(
      await codeOf(
        await submit(
          buyer,
          order,
          "PAYMENT_RECEIPT",
          fileBody("a.png", new Uint8Array())
        )
      )
    ).toEqual([422, "FILE_EMPTY"])
    expect(
      await codeOf(
        await submit(buyer, order, "PAYMENT_RECEIPT", fileBody("a.pdf"))
      )
    ).toEqual([415, "FILE_TYPE_MISMATCH"])
    expect(
      await codeOf(
        await submit(
          buyer,
          order,
          "PAYMENT_RECEIPT",
          fileBody("a.png", PNG.slice(0, -1))
        )
      )
    ).toEqual([422, "FILE_INCOMPLETE"])
    expect(
      await codeOf(
        await submit(
          buyer,
          order,
          "PAYMENT_RECEIPT",
          fileBody("a.png", new Uint8Array(10 * 1024 * 1024 + 1))
        )
      )
    ).toEqual([413, "FILE_TOO_LARGE"])
    expect(control.keys).toEqual([])
  })

  it("SC-004: ten simultaneous uploads leave five rows and five objects", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        submit(buyer, order, "PAYMENT_RECEIPT", fileBody(`r${i}.png`))
      )
    )

    const answers = await Promise.all(responses.map(codeOf))
    expect(answers.filter(([status]) => status === 201)).toHaveLength(5)
    expect(
      answers.filter(([, code]) => code === "EVIDENCE_LIMIT_REACHED")
    ).toHaveLength(5)
    const rows = await db.evidence.findMany({ where: { orderId: order.id } })
    const kept = []
    for (const key of control.keys) if (await exists(key)) kept.push(key)
    expect(control.keys).toHaveLength(10)
    expect(kept.sort()).toEqual(rows.map((row) => row.storageKey).sort())
  })

  it("re-checks the state under the lock: a change during the upload leaves nothing", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")
    control.afterPut = async () => {
      await db.order.update({
        where: { id: order.id },
        data: { state: "PAYMENT_MARKED", version: 1 },
      })
    }

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")

    expect(await codeOf(response)).toEqual([409, "ORDER_STATE_NOT_ALLOWED"])
    expect(control.keys).toHaveLength(1)
    expect(await exists(control.keys[0] ?? "")).toBe(false)
    expect(await db.evidence.count({ where: { orderId: order.id } })).toBe(0)
  })

  it("FR-018: a receipt leaves the order as it was", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")

    await submit(buyer, order, "PAYMENT_RECEIPT")
    await submit(buyer, order, "PAYMENT_RECEIPT", {
      kind: "BANK_REFERENCE",
      text: "TRX-1",
    })

    expect(
      await db.order.findUniqueOrThrow({ where: { id: order.id } })
    ).toEqual(order)
  })

  it("OD-T21: one audit entry per request, with the request id of the row", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")
    const { id } = (await response.json()) as EvidenceItem
    const requestId = response.headers.get("x-request-id") ?? ""

    const entries = await db.auditLog.findMany({ where: { requestId } })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      action: "evidence.submit",
      entityType: "Evidence",
      entityId: id,
      actorRole: "BUYER",
      actorId: buyer.userId,
      outcome: "SUCCESS",
      metadata: {
        orderId: order.id,
        context: "PAYMENT_RECEIPT",
        kind: "FILE",
        mimeType: "image/png",
        sizeBytes: PNG.length,
      },
    })
    const refused = await submit(buyer, order, "DISPUTE")
    const rejection = await db.auditLog.findMany({
      where: { requestId: refused.headers.get("x-request-id") ?? "" },
    })
    expect(rejection).toMatchObject([
      { outcome: "REJECTED", errorCode: "ORDER_STATE_NOT_ALLOWED" },
    ])
  })

  it("never writes the file name, the text or the key in the audit entry or the logs", async () => {
    const lines = capturedLogs()
    const { order, buyer } = await orderIn("IN_DISPUTE")

    const file = await submit(
      buyer,
      order,
      "DISPUTE",
      fileBody("secret-name.png")
    )
    const note = await submit(buyer, order, "DISPUTE", {
      kind: "NOTE",
      text: "secret words",
    })

    const entries = await db.auditLog.findMany({
      where: {
        requestId: {
          in: [file, note].map((r) => r.headers.get("x-request-id") ?? ""),
        },
      },
    })
    const written = JSON.stringify([entries, lines])
    expect(entries).toHaveLength(2)
    expect(written).not.toMatch(/secret|evidence\//)
  })

  it("stores texts encrypted and lists them decrypted, oldest first", async () => {
    const { order, buyer, seller } = await orderIn("IN_DISPUTE")

    await submit(buyer, order, "DISPUTE", {
      kind: "NOTE",
      text: "  I paid  \n on Monday ",
    })
    await submit(seller, order, "DISPUTE", {
      kind: "BANK_REFERENCE",
      text: "TRX-9",
    })
    await submit(seller, order, "DISPUTE")

    const rows = await db.evidence.findMany({ where: { orderId: order.id } })
    expect(JSON.stringify(rows)).not.toMatch(/paid|TRX-9/)
    const listed = (await (await list(seller, order)).json()) as EvidenceList
    expect(
      listed.items.map(({ kind, author, text }) => [kind, author.role, text])
    ).toEqual([
      ["NOTE", "buyer", "I paid on Monday"],
      ["BANK_REFERENCE", "seller", "TRX-9"],
      ["FILE", "seller", null],
    ])
    expect(listed.items[2]?.file?.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(listed.canAdd).toEqual([
      {
        context: "DISPUTE",
        kinds: ["FILE", "BANK_REFERENCE", "NOTE"],
        filesLeft: 4,
      },
    ])
    expect(
      await db.evidence.findFirst({
        where: { orderId: order.id, NOT: { disputeId: null } },
      })
    ).not.toBeNull()
  })

  it("FR-015: storage down refuses files with 503 and still takes texts", async () => {
    const { order, buyer } = await orderIn("IN_CUSTODY")
    control.failPut = true

    expect(await codeOf(await submit(buyer, order, "PAYMENT_RECEIPT"))).toEqual(
      [503, "STORAGE_UNAVAILABLE"]
    )
    expect(await db.evidence.count({ where: { orderId: order.id } })).toBe(0)
    expect(
      (
        await submit(buyer, order, "PAYMENT_RECEIPT", {
          kind: "BANK_REFERENCE",
          text: "TRX-1",
        })
      ).status
    ).toBe(201)
  })
})

describe("a failed save (FR-014, SC-005)", () => {
  async function setUp() {
    const { order, buyer } = await orderIn("IN_CUSTODY")
    return { order, buyer, lines: capturedLogs() }
  }

  const successRows = (requestId: string) =>
    db.auditLog.count({ where: { requestId, outcome: "SUCCESS" } })

  it("(a) the audit insert fails: no row, no success entry, the object is removed", async () => {
    const { order, buyer } = await setUp()
    control.failAuditInTransaction = true

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")

    expect(await codeOf(response)).toEqual([500, "INTERNAL_ERROR"])
    expect(await db.evidence.count({ where: { orderId: order.id } })).toBe(0)
    expect(await successRows(response.headers.get("x-request-id") ?? "")).toBe(
      0
    )
    expect(await exists(control.keys[0] ?? "")).toBe(false)
  })

  it("(b) the removal fails too: the key goes to the orphan log", async () => {
    const { order, buyer, lines } = await setUp()
    control.failAuditInTransaction = true
    control.failRemove = true

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")

    expect(response.status).toBe(500)
    expect(await db.evidence.count({ where: { orderId: order.id } })).toBe(0)
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "evidence.orphan_object",
        storageKey: control.keys[0],
      })
    )
    control.failRemove = false
    await storage.removeObject(control.keys[0] ?? "")
  })

  it("(c) the commit went through but its answer was lost: the evidence and its file stay", async () => {
    const { order, buyer, lines } = await setUp()
    const transaction = db.$transaction.bind(db)
    vi.spyOn(db, "$transaction").mockImplementationOnce((async (
      ...args: Parameters<typeof transaction>
    ) => {
      await transaction(...args)
      throw new Error("planted lost answer")
    }) as unknown as typeof db.$transaction)

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")

    expect(await codeOf(response)).toEqual([500, "INTERNAL_ERROR"])
    const row = await db.evidence.findFirstOrThrow({
      where: { orderId: order.id },
    })
    expect(row.storageKey).toBe(control.keys[0])
    expect(storage.removeObject).not.toHaveBeenCalled()
    const stored = await getObject(row.storageKey ?? "")
    expect(
      new Uint8Array(await new Response(stored.body).arrayBuffer())
    ).toEqual(PNG)
    // The committed entry and the error the caller got.
    const entries = await db.auditLog.findMany({
      where: { requestId: response.headers.get("x-request-id") ?? "" },
      orderBy: { createdAt: "asc" },
    })
    expect(entries.map(({ outcome, entityId }) => [outcome, entityId])).toEqual(
      [
        ["SUCCESS", row.id],
        ["ERROR", null],
      ]
    )
    expect(lines).toContainEqual(
      expect.objectContaining({
        event: "evidence.commit_unknown_recorded",
        evidenceId: row.id,
      })
    )
  })

  it("(d) the save fails and the lookup too: the object is kept for the operator", async () => {
    const { order, buyer, lines } = await setUp()
    control.failAuditInTransaction = true
    vi.spyOn(db.evidence, "findUnique").mockRejectedValueOnce(
      new Error("planted lookup failure")
    )

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")

    expect(response.status).toBe(500)
    expect(storage.removeObject).not.toHaveBeenCalled()
    expect(await exists(control.keys[0] ?? "")).toBe(true)
    expect(lines).toContainEqual(
      expect.objectContaining({
        event: "evidence.orphan_object",
        reason: "unverified",
        storageKey: control.keys[0],
      })
    )
    await storage.removeObject(control.keys[0] ?? "")
  })
})

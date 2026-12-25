import { HeadObjectCommand, NotFound } from "@aws-sdk/client-s3"
import { NextRequest } from "next/server"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { GET as download } from "@/app/api/orders/[id]/evidence/[evidenceId]/route"
import { GET, POST } from "@/app/api/orders/[id]/evidence/route"
import type { EvidenceContext } from "@/domain/evidence"
import { encrypt } from "@/lib/encryption"
import { ORDER_STATES } from "@/domain/order"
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
import { getObject, StorageUnavailableError } from "@/lib/storage"
import {
  ensureTestBucket,
  testStorageClient,
} from "@/lib/storage/testing/bucket"

import { type EvidenceItem, type EvidenceList, hashBytes } from "./evidence"

const control = vi.hoisted(() => ({
  failPut: false,
  failRemove: false,
  failAuditInTransaction: false,
  afterPut: null as null | (() => Promise<void>),
  keys: [] as string[],
  failAuditRead: false,
  getObject: null as
    null | ((key: string) => Promise<import("@/lib/storage").StoredObject>),
  gets: 0,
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
    getObject: vi.fn(async (key: string) => {
      control.gets += 1
      return control.getObject ? control.getObject(key) : actual.getObject(key)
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
        if (
          control.failAuditRead &&
          /^evidence\.(list|read)$/.test(args[0].action)
        ) {
          throw new Error("planted audit failure")
        }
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
/** The keys `putObject` makes: `evidence/` and a random UUID v4. */
const STORAGE_KEY = /evidence\/[0-9a-f]{8}-[0-9a-f]{4}-4/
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
    failAuditRead: false,
    getObject: null,
    gets: 0,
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
  bytes: Uint8Array<ArrayBuffer> = PNG,
  type = "image/png"
): FormData {
  const form = new FormData()
  form.append("file", new File([bytes], name, { type }))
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

  describe("text limit (OD-B18)", () => {
    const text = (
      order: Order,
      kind: "BANK_REFERENCE" | "NOTE",
      by: string,
      context: EvidenceContext = "DISPUTE"
    ) =>
      db.dispute
        .findUniqueOrThrow({ where: { orderId: order.id } })
        .then((dispute) =>
          createEvidence(order, {
            submittedById: by,
            context,
            disputeId: context === "DISPUTE" ? dispute.id : null,
            kind,
            storageKey: null,
            fileName: null,
            mimeType: null,
            sizeBytes: null,
            sha256: null,
            textCiphertext: encrypt("planted", {
              table: "Evidence",
              field: "textCiphertext",
              ownerId: by,
            }),
          })
        )

    it("counts per person, order and kind, across contexts; the other kind, files and the other party stay free", async () => {
      const { order, buyer, seller } = await orderIn("IN_DISPUTE")
      for (let i = 0; i < 5; i++) {
        await text(
          order,
          "BANK_REFERENCE",
          buyer.userId,
          i < 3 ? "PAYMENT_RECEIPT" : "DISPUTE"
        )
      }

      const sixth = await submit(buyer, order, "DISPUTE", {
        kind: "BANK_REFERENCE",
        text: "TRX-6",
      })
      expect(await codeOf(sixth)).toEqual([409, "TEXT_LIMIT_REACHED"])
      expect(
        await db.evidence.count({
          where: { orderId: order.id, kind: "BANK_REFERENCE" },
        })
      ).toBe(5)

      expect(
        (await submit(buyer, order, "DISPUTE", { kind: "NOTE", text: "n" }))
          .status
      ).toBe(201)
      expect((await submit(buyer, order, "DISPUTE")).status).toBe(201)
      expect(
        (
          await submit(seller, order, "DISPUTE", {
            kind: "BANK_REFERENCE",
            text: "TRX-1",
          })
        ).status
      ).toBe(201)

      const listed = (await (await list(buyer, order)).json()) as EvidenceList
      expect(listed.canAdd).toEqual([
        {
          context: "DISPUTE",
          kinds: ["FILE", "BANK_REFERENCE", "NOTE"],
          filesLeft: 4,
          textsLeft: { BANK_REFERENCE: 0, NOTE: 4 },
        },
      ])
    })

    it("rows above the limit, stored before it, are kept and nothing more is taken", async () => {
      const { order, buyer } = await orderIn("IN_DISPUTE")
      for (let i = 0; i < 7; i++) await text(order, "NOTE", buyer.userId)

      const refused = await submit(buyer, order, "DISPUTE", {
        kind: "NOTE",
        text: "eighth",
      })

      expect(await codeOf(refused)).toEqual([409, "TEXT_LIMIT_REACHED"])
      expect(
        await db.evidence.count({ where: { orderId: order.id, kind: "NOTE" } })
      ).toBe(7)
      const listed = (await (await list(buyer, order)).json()) as EvidenceList
      expect(listed.canAdd[0]?.textsLeft).toEqual({
        BANK_REFERENCE: 5,
        NOTE: 0,
      })
    })

    it("ten notes at the same time leave five: the count is under the order lock", async () => {
      const { order, buyer } = await orderIn("IN_DISPUTE")

      const responses = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          submit(buyer, order, "DISPUTE", { kind: "NOTE", text: `note ${i}` })
        )
      )

      const answers = await Promise.all(responses.map(codeOf))
      expect(answers.filter(([status]) => status === 201)).toHaveLength(5)
      expect(
        answers.filter(([, code]) => code === "TEXT_LIMIT_REACHED")
      ).toHaveLength(5)
      expect(
        await db.evidence.count({ where: { orderId: order.id, kind: "NOTE" } })
      ).toBe(5)
    })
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
    expect(written).not.toMatch(/secret/)
    expect(written).not.toMatch(STORAGE_KEY)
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
        textsLeft: { BANK_REFERENCE: 4, NOTE: 5 },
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

  async function expectRecordedAnswer(
    response: Response,
    lines: Record<string, unknown>[]
  ) {
    const item = (await response.json()) as EvidenceItem
    expect(response.status).toBe(201)
    const row = await db.evidence.findUniqueOrThrow({ where: { id: item.id } })
    expect(row.storageKey).toBe(control.keys[0])
    expect(storage.removeObject).not.toHaveBeenCalled()
    const stored = await getObject(row.storageKey ?? "")
    expect(
      new Uint8Array(await new Response(stored.body).arrayBuffer())
    ).toEqual(PNG)
    // Only the entry committed with the row: no error was answered.
    const entries = await db.auditLog.findMany({
      where: { requestId: response.headers.get("x-request-id") ?? "" },
    })
    expect(entries.map(({ outcome, entityId }) => [outcome, entityId])).toEqual(
      [["SUCCESS", row.id]]
    )
    expect(lines).toContainEqual(
      expect.objectContaining({
        event: "evidence.commit_unknown_recorded",
        evidenceId: row.id,
      })
    )
  }

  it("(c) the commit went through but its answer was lost: 201 with the stored item", async () => {
    const { order, buyer, lines } = await setUp()
    const transaction = db.$transaction.bind(db)
    vi.spyOn(db, "$transaction").mockImplementationOnce((async (
      ...args: Parameters<typeof transaction>
    ) => {
      await transaction(...args)
      throw new Error("planted lost answer")
    }) as unknown as typeof db.$transaction)

    await expectRecordedAnswer(
      await submit(buyer, order, "PAYMENT_RECEIPT"),
      lines
    )
  })

  it("(c') the lookup waits for a commit still being applied", async () => {
    const { order, buyer, lines } = await setUp()
    const transaction = db.$transaction.bind(db) as (
      fn: (tx: unknown) => Promise<unknown>
    ) => Promise<unknown>
    let commit: Promise<unknown> = Promise.resolve()
    // The row and its lock exist, the answer is lost, and the commit ends only later.
    vi.spyOn(db, "$transaction").mockImplementationOnce(
      ((fn: (tx: unknown) => Promise<unknown>) =>
        new Promise((_, reject) => {
          commit = transaction(async (tx) => {
            const result = await fn(tx)
            reject(new Error("planted lost answer"))
            await new Promise((resolve) => setTimeout(resolve, 300))
            return result
          })
        })) as unknown as typeof db.$transaction
    )

    const response = await submit(buyer, order, "PAYMENT_RECEIPT")
    await commit

    await expectRecordedAnswer(response, lines)
  })

  it("(d) the save fails and the lookup too: the object is kept for the operator", async () => {
    const { order, buyer, lines } = await setUp()
    control.failAuditInTransaction = true
    const transaction = db.$transaction.bind(db)
    vi.spyOn(db, "$transaction")
      .mockImplementationOnce(transaction as typeof db.$transaction)
      .mockRejectedValueOnce(new Error("planted lookup failure"))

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

const ascii = (text: string) => [...new TextEncoder().encode(text)]
const JPEG = new Uint8Array([
  0xff,
  0xd8,
  0xff,
  0xdb,
  0x00,
  0x43,
  ...new Array<number>(65).fill(1),
  0xff,
  0xda,
  0x00,
  0x08,
  1,
  1,
  0,
  0,
  0x3f,
  0,
  0x12,
  0x34,
  0xff,
  0xd9,
])
const WEBP = new Uint8Array([
  ...ascii("RIFF"),
  16,
  0,
  0,
  0,
  ...ascii("WEBP"),
  ...ascii("VP8 "),
  4,
  0,
  0,
  0,
  1,
  2,
  3,
  4,
])
const PDF = new Uint8Array(
  ascii("%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n")
)

function fetchFile(person: Person, orderId: string, evidenceId: string) {
  return download(
    new NextRequest(`${ORIGIN}/api/orders/${orderId}/evidence/${evidenceId}`, {
      headers: { cookie: `p2p_session=${person.token}` },
    }),
    { params: Promise.resolve({ id: orderId, evidenceId }) }
  )
}

/** A disputed order with one file and one note of the buyer, and the arbiter's session. */
async function disputedWithFile() {
  const people = await orderIn("IN_DISPUTE")
  const arbiter = await newPerson()
  vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
    arbiter.address as never
  )
  const file = (await (
    await submit(people.buyer, people.order, "DISPUTE", fileBody("proof.png"))
  ).json()) as EvidenceItem
  const note = (await (
    await submit(people.buyer, people.order, "DISPUTE", {
      kind: "NOTE",
      text: "paid",
    })
  ).json()) as EvidenceItem
  return { ...people, arbiter, file, note }
}

const auditOf = (response: Response) =>
  db.auditLog.findMany({
    where: { requestId: response.headers.get("x-request-id") ?? "" },
  })

describe("reading evidence (FR-019 - FR-022)", () => {
  it.each(ORDER_STATES)(
    "SC-001: a third user gets 404 on the list and the file in %s",
    async (state) => {
      const { order } = await orderIn(state)
      const { id } = await createEvidence(order)
      const stranger = await newPerson()

      expect(await codeOf(await list(stranger, order))).toEqual([
        404,
        "ORDER_NOT_FOUND",
      ])
      expect(await codeOf(await fetchFile(stranger, order.id, id))).toEqual([
        404,
        "ORDER_NOT_FOUND",
      ])
      expect(control.gets).toBe(0)
    }
  )

  it("SC-002: each type downloads byte for byte, with the hash on record", async () => {
    const { order, buyer, seller } = await orderIn("IN_CUSTODY")
    const files = [
      ["photo.jpg", JPEG, "image/jpeg"],
      ["scan.png", PNG, "image/png"],
      ["shot.webp", WEBP, "image/webp"],
      ["bank.pdf", PDF, "application/pdf"],
    ] as const

    for (const [name, bytes, type] of files) {
      const response = await submit(
        buyer,
        order,
        "PAYMENT_RECEIPT",
        fileBody(name, bytes, type)
      )
      const item = (await response.json()) as EvidenceItem
      expect(response.status).toBe(201)

      const served = await fetchFile(seller, order.id, item.id)
      const body = new Uint8Array(await served.arrayBuffer())
      expect(served.status).toBe(200)
      expect(served.headers.get("content-type")).toBe(type)
      expect(served.headers.get("content-security-policy")).toBe("sandbox")
      expect(body).toEqual(bytes)
      expect(hashBytes(body)).toBe(item.file?.sha256)
    }
  })

  it("answers 404 for a text item, another order's file and an unknown id", async () => {
    const { order, buyer, note } = await disputedWithFile()
    const other = await disputedWithFile()

    for (const id of [
      note.id,
      other.file.id,
      "019b0000-0000-7000-8000-000000000000",
      "not-an-id",
    ]) {
      expect(await codeOf(await fetchFile(buyer, order.id, id))).toEqual([
        404,
        "EVIDENCE_NOT_FOUND",
      ])
    }
    expect(control.gets).toBe(0)
  })

  it("the arbiter: 404 before any dispute, then one audit entry per list and file", async () => {
    const { order, arbiter, file } = await disputedWithFile()
    const never = await orderIn("PAYMENT_MARKED")
    const neverFile = await createEvidence(never.order)

    expect(await codeOf(await list(arbiter, never.order))).toEqual([
      404,
      "ORDER_NOT_FOUND",
    ])
    expect(
      await codeOf(await fetchFile(arbiter, never.order.id, neverFile.id))
    ).toEqual([404, "ORDER_NOT_FOUND"])

    const listed = await list(arbiter, order)
    expect(listed.status).toBe(200)
    expect(await auditOf(listed)).toMatchObject([
      {
        action: "evidence.list",
        entityType: "Order",
        entityId: order.id,
        actorRole: "ARBITER",
        outcome: "SUCCESS",
      },
    ])
    const served = await fetchFile(arbiter, order.id, file.id)
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG)
    expect(await auditOf(served)).toMatchObject([
      {
        action: "evidence.read",
        entityType: "Evidence",
        entityId: file.id,
        actorRole: "ARBITER",
        outcome: "SUCCESS",
        metadata: { orderId: order.id },
      },
    ])
  })

  it("the parties' reads are not audited", async () => {
    const { order, buyer, file } = await disputedWithFile()

    expect(await auditOf(await list(buyer, order))).toEqual([])
    const served = await fetchFile(buyer, order.id, file.id)
    await served.arrayBuffer()
    expect(await auditOf(served)).toEqual([])
  })

  it("FR-022: if the arbiter's read cannot be recorded, no data", async () => {
    const { order, arbiter, file } = await disputedWithFile()
    control.failAuditRead = true

    const listed = await list(arbiter, order)
    const served = await fetchFile(arbiter, order.id, file.id)

    expect(await codeOf(listed)).toEqual([500, "INTERNAL_ERROR"])
    expect(await codeOf(served)).toEqual([500, "INTERNAL_ERROR"])
    expect(control.gets).toBe(0)
  })

  it("a missing object answers 500 and tells the operator", async () => {
    const lines = capturedLogs()
    const { order, buyer } = await orderIn("IN_CUSTODY")
    const { id, storageKey } = await createEvidence(order)

    const response = await fetchFile(buyer, order.id, id)
    const text = await response.text()

    expect(response.status).toBe(500)
    expect(text).not.toContain(storageKey ?? "-")
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "evidence.object_missing",
        evidenceId: id,
        storageKey,
      })
    )
  })

  it("storage down before the first byte answers 503", async () => {
    const { order, buyer, file } = await disputedWithFile()
    control.getObject = () =>
      Promise.reject(
        new StorageUnavailableError({ cause: new Error("planted") })
      )

    expect(await codeOf(await fetchFile(buyer, order.id, file.id))).toEqual([
      503,
      "STORAGE_UNAVAILABLE",
    ])
  })

  it("storage failing midway ends the answer and is logged", async () => {
    const lines = capturedLogs()
    const { order, buyer, file } = await disputedWithFile()
    let sent = false
    control.getObject = () =>
      Promise.resolve({
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent) controller.error(new Error("planted reset"))
            else controller.enqueue(PNG.slice(0, 8))
            sent = true
          },
        }),
        contentType: "image/png",
        contentLength: PNG.length,
      })

    const response = await fetchFile(buyer, order.id, file.id)

    expect(response.status).toBe(200)
    await expect(response.arrayBuffer()).rejects.toThrow()
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: "error",
        event: "evidence.stream_failed",
        evidenceId: file.id,
      })
    )
    expect(JSON.stringify(lines)).not.toMatch(STORAGE_KEY)
  })

  it("a client that leaves cancels the read from storage", async () => {
    const { order, buyer, file } = await disputedWithFile()
    const cancelled = vi.fn()
    control.getObject = () =>
      Promise.resolve({
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(PNG.slice(0, 4))
          },
          cancel: cancelled,
        }),
        contentType: "image/png",
        contentLength: PNG.length,
      })

    const response = await fetchFile(buyer, order.id, file.id)
    const reader = response.body?.getReader()
    await reader?.read()
    await reader?.cancel("client left")

    expect(cancelled).toHaveBeenCalledOnce()
  })

  it("FR-021: no answer holds a storage key", async () => {
    const { order, buyer, file } = await disputedWithFile()
    const responses = [
      await list(buyer, order),
      await fetchFile(buyer, order.id, file.id),
    ]

    for (const response of responses) {
      const text = new TextDecoder().decode(await response.arrayBuffer())
      expect(
        text + JSON.stringify(Object.fromEntries(response.headers))
      ).not.toMatch(STORAGE_KEY)
    }
  })
})

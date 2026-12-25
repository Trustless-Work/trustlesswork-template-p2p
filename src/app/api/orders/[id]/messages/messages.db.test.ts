import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ORDER_STATES, type OrderState } from "@/domain/order"
import type { Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"
import { serverEnv } from "@/lib/env/server"
import type { ChatItem, ChatPage } from "@/server/chat"

import { GET, POST } from "./route"

interface Person {
  userId: string
  token: string
  address: string
}

const ORIGIN = "http://localhost:3000"
const OPEN: readonly OrderState[] = [
  "CREATED",
  "IN_CUSTODY",
  "PAYMENT_MARKED",
  "IN_DISPUTE",
]
const CLOSED: readonly OrderState[] = ["COMPLETED", "CANCELLED"]

afterEach(() => {
  vi.restoreAllMocks()
})

async function newPerson(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token, address: session.walletAddress }
}

async function asArbiter(): Promise<Person> {
  const arbiter = await newPerson()
  vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
    arbiter.address as never
  )
  return arbiter
}

async function orderIn(state: OrderState = "IN_CUSTODY") {
  const [buyer, seller] = [await newPerson(), await newPerson()]
  const order = await createOrder({
    state,
    buyerId: buyer.userId,
    sellerId: seller.userId,
    buyerAddress: buyer.address,
    sellerAddress: seller.address,
  })
  return { order, buyer, seller }
}

const at = (id: string) => ({ params: Promise.resolve({ id }) })

function send(
  person: Person | null,
  order: Pick<Order, "id">,
  body: unknown,
  { origin = ORIGIN }: { origin?: string | null } = {}
) {
  return POST(
    new NextRequest(`${ORIGIN}/api/orders/${order.id}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(origin && { origin }),
        ...(person && { cookie: `p2p_session=${person.token}` }),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    at(order.id)
  )
}

function read(person: Person | null, order: Pick<Order, "id">, query = "") {
  return GET(
    new NextRequest(`${ORIGIN}/api/orders/${order.id}/messages${query}`, {
      headers: person ? { cookie: `p2p_session=${person.token}` } : {},
    }),
    at(order.id)
  )
}

async function codeOf(response: Response): Promise<[number, string]> {
  const body = (await response.json()) as { code?: string }
  return [response.status, body.code ?? ""]
}

async function pageOf(response: Response): Promise<ChatPage> {
  expect(response.status).toBe(200)
  return (await response.json()) as ChatPage
}

/** Messages written straight to the table, at the given times (several may share one). */
async function seed(
  order: Order,
  times: readonly Date[]
): Promise<{ id: string; body: string }[]> {
  const rows = []
  for (const [index, createdAt] of times.entries()) {
    rows.push(
      await db.chatMessage.create({
        data: {
          orderId: order.id,
          authorId: index % 2 ? order.sellerId : order.buyerId,
          body: `message ${index}`,
          createdAt,
        },
        select: { id: true, body: true },
      })
    )
  }
  return rows
}

/** The order the API promises: `(createdAt, id)`. */
async function storedOrder(order: Order) {
  return db.chatMessage.findMany({
    where: { orderId: order.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  })
}

describe("who reads and who writes (FR-021, FR-024)", () => {
  it.each(ORDER_STATES)(
    "a stranger gets 404 in %s, reading and writing",
    async (state) => {
      const { order } = await orderIn(state)
      const stranger = await newPerson()

      expect(await codeOf(await read(stranger, order))).toEqual([
        404,
        "ORDER_NOT_FOUND",
      ])
      expect(await codeOf(await send(stranger, order, { body: "hi" }))).toEqual(
        [404, "ORDER_NOT_FOUND"]
      )
      expect(await db.chatMessage.count({ where: { orderId: order.id } })).toBe(
        0
      )
    }
  )

  it("no session: 401", async () => {
    const { order } = await orderIn()

    expect((await read(null, order)).status).toBe(401)
    expect((await send(null, order, { body: "hi" })).status).toBe(401)
  })

  it("a POST from another origin is refused before anything", async () => {
    const { order, buyer } = await orderIn()

    expect(
      await codeOf(await send(buyer, order, { body: "hi" }, { origin: null }))
    ).toEqual([403, "ORIGIN_NOT_ALLOWED"])
  })

  it.each(OPEN)("both parties write and read in %s", async (state) => {
    const { order, buyer, seller } = await orderIn(state)

    const sent = await send(buyer, order, { body: "Paid from my bank" })
    expect(sent.status).toBe(201)
    expect(sent.headers.get("cache-control")).toBe("no-store")
    expect(await sent.json()).toMatchObject({
      body: "Paid from my bank",
      author: { role: "buyer", shortAddress: expect.stringContaining("…") },
    })
    expect((await send(seller, order, { body: "Checking" })).status).toBe(201)

    const response = await read(seller, order)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const page = await pageOf(response)
    expect(page).toMatchObject({
      hasOlder: false,
      canWrite: true,
      nextPollSeconds: 5,
    })
    expect(
      page.messages.map(({ author, body }) => [author.role, body])
    ).toEqual([
      ["buyer", "Paid from my bank"],
      ["seller", "Checking"],
    ])
  })

  it.each(CLOSED)(
    "%s: the parties still read, and writing is 409",
    async (state) => {
      const { order, buyer, seller } = await orderIn(state)
      await seed(order, [new Date()])

      for (const party of [buyer, seller]) {
        const page = await pageOf(await read(party, order))
        expect(page.canWrite).toBe(false)
        expect(page.messages).toHaveLength(1)
        expect(
          await codeOf(await send(party, order, { body: "late" }))
        ).toEqual([409, "ORDER_STATE_NOT_ALLOWED"])
      }
      expect(await db.chatMessage.count({ where: { orderId: order.id } })).toBe(
        1
      )
    }
  )

  it("OD-B19: a held order keeps its chat", async () => {
    const { order, buyer } = await orderIn("PAYMENT_MARKED")
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date() },
    })

    expect((await send(buyer, order, { body: "still here" })).status).toBe(201)
    expect((await pageOf(await read(buyer, order))).canWrite).toBe(true)
  })

  it("the arbiter reads only in IN_DISPUTE, and never writes", async () => {
    const arbiter = await asArbiter()

    for (const state of ORDER_STATES) {
      const { order } = await orderIn(state)
      await seed(order, [new Date()])

      if (state === "IN_DISPUTE") {
        const page = await pageOf(await read(arbiter, order))
        expect(page).toMatchObject({ canWrite: false })
        expect(page.messages).toHaveLength(1)
        expect(
          await codeOf(await send(arbiter, order, { body: "ruling" }))
        ).toEqual([403, "ACTOR_NOT_ALLOWED"])
      } else {
        expect(await codeOf(await read(arbiter, order))).toEqual([
          404,
          "ORDER_NOT_FOUND",
        ])
        expect(
          await codeOf(await send(arbiter, order, { body: "ruling" }))
        ).toEqual([404, "ORDER_NOT_FOUND"])
      }
      expect(await db.chatMessage.count({ where: { orderId: order.id } })).toBe(
        1
      )
    }
  })
})

describe("text only (FR-022)", () => {
  it("SC-006: a script comes back as the same text", async () => {
    const { order, buyer } = await orderIn()
    const script = "<script>alert(1)</script> see https://evil.example/x"

    const item = (await (
      await send(buyer, order, { body: script })
    ).json()) as ChatItem
    expect(item.body).toBe(script)
    expect((await pageOf(await read(buyer, order))).messages[0].body).toBe(
      script
    )
  })

  it("collapses spaces and line breaks into one line", async () => {
    const { order, buyer } = await orderIn()

    const item = (await (
      await send(buyer, order, { body: "  two\n\nlines \t here  " })
    ).json()) as ChatItem
    expect(item.body).toBe("two lines here")
  })

  it.each([
    ["only spaces", "   \n\t "],
    ["over 1000 characters", "a".repeat(1001)],
    ["an invisible character", "pay\u200Bme"],
    ["a direction character", "\u202Eevil"],
    ["no text field", null],
  ])("refuses %s with 400 and stores nothing", async (_, body) => {
    const { order, buyer } = await orderIn()

    expect(
      await codeOf(await send(buyer, order, body === null ? {} : { body }))
    ).toEqual([400, "VALIDATION_FAILED"])
    expect(await db.chatMessage.count({ where: { orderId: order.id } })).toBe(0)
  })

  it("accepts exactly 1000 characters, counted as people count them", async () => {
    const { order, buyer } = await orderIn()

    expect((await send(buyer, order, { body: "ñ".repeat(1000) })).status).toBe(
      201
    )
    expect((await send(buyer, order, { body: "😀".repeat(1000) })).status).toBe(
      201
    )
  })

  it("refuses a body over 16 KiB with 413", async () => {
    const { order, buyer } = await orderIn()

    expect(
      await codeOf(await send(buyer, order, { body: "a".repeat(17 * 1024) }))
    ).toEqual([413, "FILE_TOO_LARGE"])
  })
})

describe("pages (FR-025, contract §4)", () => {
  it("60 messages: the latest 50 with hasOlder, then `before` gives the first 10", async () => {
    const { order, buyer } = await orderIn("IN_DISPUTE")
    const start = Date.now() - 600_000
    const seeded = await seed(
      order,
      Array.from({ length: 60 }, (_, i) => new Date(start + i * 1000))
    )
    const arbiter = await asArbiter()

    for (const reader of [buyer, arbiter]) {
      const latest = await pageOf(await read(reader, order))
      expect(latest.hasOlder).toBe(true)
      expect(latest.messages.map(({ body }) => body)).toEqual(
        seeded.slice(10).map(({ body }) => body)
      )

      const older = await pageOf(
        await read(reader, order, `?before=${latest.messages[0].id}`)
      )
      expect(older.hasOlder).toBe(false)
      expect(older.messages.map(({ body }) => body)).toEqual(
        seeded.slice(0, 10).map(({ body }) => body)
      )
    }
  })

  it("no message lost or repeated when many share a createdAt, going back and forward", async () => {
    const { order, buyer } = await orderIn()
    const base = Date.now() - 600_000
    // 23 messages on 3 instants: the ids alone decide inside each instant.
    await seed(
      order,
      Array.from({ length: 23 }, (_, i) => new Date(base + (i % 3) * 1000))
    )
    const expected = (await storedOrder(order)).map(({ id }) => id)

    const back: string[] = []
    let page = await pageOf(await read(buyer, order, "?limit=4"))
    back.unshift(...page.messages.map(({ id }) => id))
    while (page.hasOlder) {
      page = await pageOf(
        await read(buyer, order, `?limit=4&before=${page.messages[0].id}`)
      )
      back.unshift(...page.messages.map(({ id }) => id))
    }
    expect(back).toEqual(expected)

    const forward = [expected[0]]
    for (;;) {
      const next = await pageOf(
        await read(buyer, order, `?limit=4&after=${forward.at(-1)}`)
      )
      if (next.messages.length === 0) break
      forward.push(...next.messages.map(({ id }) => id))
    }
    expect(forward).toEqual(expected)
  })

  it("`after` the newest message is empty, and still says whether one can write", async () => {
    const { order, buyer } = await orderIn("COMPLETED")
    const [only] = await seed(order, [new Date()])

    expect(
      await pageOf(await read(buyer, order, `?after=${only.id}`))
    ).toMatchObject({ messages: [], canWrite: false })
  })

  it.each([
    ["`before` with `after`", (id: string) => `?before=${id}&after=${id}`],
    ["a cursor that is not an id", () => "?after=not-an-id"],
    ["a limit above 50", () => "?limit=51"],
    ["a limit of 0", () => "?limit=0"],
  ])("400 for %s", async (_, query) => {
    const { order, buyer } = await orderIn()
    const [message] = await seed(order, [new Date()])

    expect(await codeOf(await read(buyer, order, query(message.id)))).toEqual([
      400,
      "VALIDATION_FAILED",
    ])
  })

  it("a cursor of another order is refused, both ways", async () => {
    const mine = await orderIn()
    const other = await orderIn()
    const [foreign] = await seed(other.order, [new Date()])

    for (const side of ["before", "after"]) {
      expect(
        await codeOf(
          await read(mine.buyer, mine.order, `?${side}=${foreign.id}`)
        )
      ).toEqual([400, "VALIDATION_FAILED"])
    }
  })
})

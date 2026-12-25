import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import { GET, POST } from "@/app/api/orders/[id]/messages/route"
import type { OrderState } from "@/domain/order"
import type { Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"

import type { ChatItem, ChatPage } from "./chat"

interface Person {
  userId: string
  token: string
  address: string
}

const ORIGIN = "http://localhost:3000"

afterEach(() => {
  vi.restoreAllMocks()
})

async function newPerson(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token, address: session.walletAddress }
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

function send(person: Person, order: Pick<Order, "id">, body: string) {
  return POST(
    new NextRequest(`${ORIGIN}/api/orders/${order.id}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        cookie: `p2p_session=${person.token}`,
      },
      body: JSON.stringify({ body }),
    }),
    at(order.id)
  )
}

async function read(person: Person, order: Pick<Order, "id">, query = "") {
  const response = await GET(
    new NextRequest(`${ORIGIN}/api/orders/${order.id}/messages${query}`, {
      headers: { cookie: `p2p_session=${person.token}` },
    }),
    at(order.id)
  )
  expect(response.status).toBe(200)
  return (await response.json()) as ChatPage
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

function capturedLogs(): string[] {
  const lines: string[] = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: unknown) => {
      lines.push(String(line))
    })
  }
  return lines
}

describe("the limit of 10 messages a minute (FR-023)", () => {
  it("the 11th is 429 with the seconds to wait; the other party and other orders are not affected", async () => {
    const { order, buyer, seller } = await orderIn()
    const other = await orderIn()
    for (let i = 0; i < 10; i++) {
      expect((await send(buyer, order, `m${i}`)).status).toBe(201)
    }

    const refused = await send(buyer, order, "one too many")
    const body = (await refused.json()) as {
      code: string
      retryAfterSeconds: number
      requestId: string
    }
    expect(refused.status).toBe(429)
    expect(body).toMatchObject({
      code: "CHAT_RATE_LIMITED",
      requestId: expect.any(String),
    })
    expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(60)
    expect(refused.headers.get("retry-after")).toBe(
      String(body.retryAfterSeconds)
    )

    expect((await send(seller, order, "my turn")).status).toBe(201)
    const elsewhere = await createOrder({
      state: "IN_CUSTODY",
      buyerId: buyer.userId,
      buyerAddress: buyer.address,
    })
    expect((await send(buyer, elsewhere, "other order")).status).toBe(201)
    expect((await send(other.buyer, other.order, "unrelated")).status).toBe(201)
    expect(
      await db.chatMessage.count({
        where: { orderId: order.id, authorId: buyer.userId },
      })
    ).toBe(10)
  })

  it("counted under the order lock: 20 sends at once store 10", async () => {
    const { order, buyer } = await orderIn()

    const statuses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        send(buyer, order, `burst ${i}`).then(({ status }) => status)
      )
    )

    expect(statuses.filter((status) => status === 201)).toHaveLength(10)
    expect(statuses.filter((status) => status === 429)).toHaveLength(10)
    expect(await db.chatMessage.count({ where: { orderId: order.id } })).toBe(
      10
    )
  })
})

describe("the `after` poll never skips a message (FR-025)", () => {
  it("a message whose transaction began before another committed still sorts after it", async () => {
    const { order, buyer, seller } = await orderIn()
    let release!: () => void
    const held = new Promise<void>((done) => {
      release = done
    })
    let other!: { id: string; createdAt: Date }

    // Another writer holds the order lock and commits a message while the buyer's send waits.
    const holder = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${order.id}::uuid FOR UPDATE`
        await held
        other = await tx.chatMessage.create({
          data: {
            orderId: order.id,
            authorId: seller.userId,
            body: "committed first",
            createdAt: new Date(),
          },
          select: { id: true, createdAt: true },
        })
      },
      { timeout: 10_000 }
    )
    await sleep(50)
    const late = send(buyer, order, "began first, committed last")
    await sleep(300)
    release()
    await holder

    const response = await late
    expect(response.status).toBe(201)
    const item = (await response.json()) as ChatItem
    expect(new Date(item.createdAt).getTime()).toBeGreaterThan(
      other.createdAt.getTime()
    )
    expect(
      (await read(seller, order, `?after=${other.id}`)).messages.map(
        ({ id }) => id
      )
    ).toEqual([item.id])
  })

  it("a new message sorts after the last one even when the clock is behind it", async () => {
    const { order, buyer } = await orderIn()
    const ahead = await db.chatMessage.create({
      data: {
        orderId: order.id,
        authorId: order.sellerId,
        body: "from a clock 30 s ahead",
        createdAt: new Date(Date.now() + 30_000),
      },
    })

    const item = (await (await send(buyer, order, "now")).json()) as ChatItem

    expect(new Date(item.createdAt).getTime()).toBe(
      ahead.createdAt.getTime() + 1
    )
    expect(
      (await read(buyer, order, `?after=${ahead.id}`)).messages.map(
        ({ id }) => id
      )
    ).toEqual([item.id])
  })

  it("a poll running during 20 sends of both parties sees each message exactly once, in order", async () => {
    const { order, buyer, seller } = await orderIn()
    const first = (await (await send(buyer, order, "start")).json()) as ChatItem
    const seen = [first.id]
    let sending = true

    const poller = (async () => {
      while (sending) {
        const page = await read(seller, order, `?after=${seen.at(-1)}`)
        seen.push(...page.messages.map(({ id }) => id))
      }
      const rest = await read(seller, order, `?after=${seen.at(-1)}`)
      seen.push(...rest.messages.map(({ id }) => id))
    })()
    await Promise.all(
      Array.from({ length: 18 }, (_, i) =>
        send(i % 2 ? buyer : seller, order, `parallel ${i}`)
      )
    )
    sending = false
    await poller

    const stored = await db.chatMessage.findMany({
      where: { orderId: order.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    })
    expect(stored).toHaveLength(19)
    expect(seen).toEqual(stored.map(({ id }) => id))
  })
})

describe("the text stays out of logs and the audit log (FR-027)", () => {
  it("neither a sent, a refused nor an invalid message leaves its text behind", async () => {
    const { order, buyer } = await orderIn()
    const marker = "secret-iban-ES9121000418450200051332"
    const lines = capturedLogs()

    const sent = (await (await send(buyer, order, marker)).json()) as ChatItem
    await send(buyer, order, `${marker}\u200B`)
    await db.order.update({
      where: { id: order.id },
      data: { state: "CANCELLED" },
    })
    await send(buyer, order, marker)
    await read(buyer, order)

    expect(lines.length).toBeGreaterThan(0)
    expect(lines.join("\n")).not.toContain("secret-iban")
    const entries = await db.auditLog.findMany({
      where: { action: "chat.post", actorId: buyer.userId },
    })
    expect(entries.map(({ outcome }) => outcome).sort()).toEqual([
      "REJECTED",
      "REJECTED",
      "SUCCESS",
    ])
    expect(JSON.stringify(entries)).not.toContain("secret-iban")
    expect(entries.find(({ outcome }) => outcome === "SUCCESS")).toMatchObject({
      entityType: "ChatMessage",
      entityId: sent.id,
    })
  })
})

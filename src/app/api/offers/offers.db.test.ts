import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as archiveAccount } from "@/app/api/payment-accounts/[id]/archive/route"
import { POST as createAccount } from "@/app/api/payment-accounts/route"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createOffer, createOrder } from "@/lib/db/testing/records"
import { serverEnv } from "@/lib/env/server"
import { reserveLiquidity } from "@/server/offers"
import { lockPaymentAccounts } from "@/server/payment-accounts"
import type { DecimalAmount } from "@/types"

import { GET as read } from "./[id]/route"
import { POST as withdraw } from "./[id]/withdraw/route"
import { GET as listMine } from "./mine/route"
import { GET as market, POST as publish } from "./route"

interface Person {
  userId: string
  token: string
  address: string
}
interface Offer {
  id: string
  isOwn: boolean
  situation: string
  availableAmount: string
}

const PRIVATE = /DE89|0532|Ana|Savings|paymentAccount|authorId/
const none = { params: Promise.resolve({}) }
const at = (id: string) => ({ params: Promise.resolve({ id }) })

let seller: Person
let buyer: Person

async function newPerson(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token, address: session.walletAddress }
}

function request(
  { token }: Person,
  {
    method = "GET",
    query = "",
    body,
  }: {
    method?: string
    query?: string
    body?: unknown
  } = {}
) {
  return new NextRequest(`http://localhost:3000/api/offers${query}`, {
    method,
    headers: {
      origin: "http://localhost:3000",
      cookie: `p2p_session=${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function addAccount(owner: Person, currency = "EUR"): Promise<string> {
  const response = await createAccount(
    request(owner, {
      method: "POST",
      body:
        currency === "EUR"
          ? {
              methodCode: "SEPA",
              fiatCurrency: "EUR",
              label: "Savings",
              details: { holder: "Ana Pérez", iban: "DE89370400440532013000" },
            }
          : {
              methodCode: "WISE",
              fiatCurrency: currency,
              label: "Savings",
              details: { holder: "Ana Pérez", email: "ana@example.com" },
            },
    }),
    none
  )
  return ((await response.json()) as { id: string }).id
}

const conditions = {
  fiatCurrency: "EUR",
  price: "0.92",
  minAmount: "10",
  maxAmount: "50",
  totalAmount: "100",
  paymentWindowMinutes: 30,
}
const sale = (accountId: string | null) => ({
  ...conditions,
  direction: "SELL",
  paymentMethods: [{ methodCode: "SEPA", paymentAccountId: accountId }],
})
const PURCHASE = { ...sale(null), direction: "BUY" }

const post = (person: Person, body: unknown) =>
  publish(request(person, { method: "POST", body }), none)

async function published(person: Person, body: unknown): Promise<Offer> {
  const response = await post(person, body)
  expect(response.status).toBe(201)
  return (await response.json()) as Offer
}

async function search(person: Person, query: string) {
  const response = await market(request(person, { query: `?${query}` }), none)
  expect(response.status).toBe(200)
  return (await response.json()) as {
    offers: Offer[]
    nextCursor: string | null
  }
}

const idsOf = async (person: Person, query: string) =>
  (await search(person, query)).offers.map(({ id }) => id)

const withdrawAs = (person: Person, id: string) =>
  withdraw(request(person, { method: "POST" }), at(id))

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  // The market shows the offers of everybody: each test starts with it empty.
  await db.offer.updateMany({ data: { status: "WITHDRAWN" } })
  seller = await newPerson()
  buyer = await newPerson()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("publishing", () => {
  it("stores a sell offer of the session, with all its liquidity", async () => {
    const accountId = await addAccount(seller)
    const { id } = await published(seller, {
      ...sale(accountId),
      authorId: buyer.userId,
      availableAmount: "9999",
      assetIssuer: "other",
    })

    const stored = await db.offer.findUniqueOrThrow({
      where: { id },
      include: { paymentMethods: true },
    })
    expect(stored).toMatchObject({
      authorId: seller.userId,
      direction: "SELL",
      status: "ACTIVE",
      assetIssuer: serverEnv.escrow.asset.issuer,
      paymentMethods: [{ methodCode: "SEPA", paymentAccountId: accountId }],
    })
    expect(stored.availableAmount.toFixed()).toBe("100")
  })

  it("stores a buy offer without accounts", async () => {
    const { id } = await published(buyer, PURCHASE)
    expect(
      await db.offerPaymentMethod.findMany({ where: { offerId: id } })
    ).toEqual([{ offerId: id, methodCode: "SEPA", paymentAccountId: null }])
  })

  it("refuses an account that is foreign, archived, unknown, or of another method or currency", async () => {
    const archived = await addAccount(seller)
    await archiveAccount(request(seller, { method: "POST" }), at(archived))
    const dollars = await addAccount(seller, "USD")
    const attempts = [
      sale(await addAccount(buyer)),
      sale(archived),
      sale("01890a5d-ac96-774b-bcce-b302099a8057"),
      {
        ...sale(null),
        paymentMethods: [{ methodCode: "WISE", paymentAccountId: dollars }],
      },
      sale(dollars),
      {
        ...sale(null),
        paymentMethods: [
          { methodCode: "WISE", paymentAccountId: await addAccount(seller) },
        ],
      },
    ]

    for (const body of attempts) {
      const response = await post(seller, body)
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({
        code: "PAYMENT_ACCOUNT_UNAVAILABLE",
      })
    }
    const count = await db.offer.count({ where: { authorId: seller.userId } })
    expect(count).toBe(0)
  })

  it("applies the rules of the domain", async () => {
    const response = await post(buyer, { ...PURCHASE, maxAmount: "5" })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      message: "The request is not valid: maxAmount",
    })
  })

  it("OD-B06: refuses the arbiter", async () => {
    vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
      buyer.address as never
    )
    const response = await post(buyer, PURCHASE)
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      code: "ARBITER_CANNOT_TRADE",
    })
  })
})

describe("market", () => {
  it("shows the conditions and who publishes, and never the account (OD-B09)", async () => {
    const { id } = await published(seller, sale(await addAccount(seller)))
    const { address } = seller
    const responses = [
      await market(request(buyer, { query: "?direction=SELL" }), none),
      await listMine(request(seller), none),
      await read(request(buyer), at(id)),
      await read(request(seller), at(id)),
    ]
    const texts = await Promise.all(responses.map((each) => each.text()))

    expect(JSON.parse(texts[0] ?? "")).toEqual({
      offers: [
        {
          id,
          direction: "SELL",
          situation: "ACTIVE",
          assetCode: "USDC",
          fiatCurrency: "EUR",
          price: "0.92",
          minAmount: "10",
          maxAmount: "50",
          totalAmount: "100",
          availableAmount: "100",
          paymentWindowMinutes: 30,
          methodCodes: ["SEPA"],
          createdAt: expect.any(String),
          author: {
            displayName: null,
            shortAddress: `${address.slice(0, 4)}…${address.slice(-4)}`,
          },
          isOwn: false,
        },
      ],
      nextCursor: null,
    })
    for (const text of texts) {
      expect(text).toContain(id)
      expect(text).not.toMatch(PRIVATE)
    }
  })

  it("separates sell and buy offers, and marks the own ones", async () => {
    const sell = await published(seller, sale(await addAccount(seller)))
    const buy = await published(buyer, PURCHASE)

    expect(await idsOf(buyer, "direction=SELL")).toEqual([sell.id])
    const { offers } = await search(buyer, "direction=BUY")
    expect(offers).toEqual([
      expect.objectContaining({ id: buy.id, isOwn: true }),
    ])
  })

  it("filters by currency, method and amount", async () => {
    const euros = await published(buyer, PURCHASE)
    const dollars = await published(buyer, {
      ...PURCHASE,
      fiatCurrency: "USD",
      minAmount: "60",
      maxAmount: "80",
      paymentMethods: [
        { methodCode: "ACH", paymentAccountId: null },
        { methodCode: "WISE", paymentAccountId: null },
      ],
    })
    const find = (filters: string) => idsOf(seller, `direction=BUY&${filters}`)

    expect(await find("")).toEqual([dollars.id, euros.id])
    expect(await find("currency=USD")).toEqual([dollars.id])
    expect(await find("method=WISE")).toEqual([dollars.id])
    expect(await find("method=SEPA")).toEqual([euros.id])
    expect(await find("currency=EUR&method=WISE")).toEqual([])
    expect(await find("amount=10")).toEqual([euros.id])
    expect(await find("amount=9.9999999")).toEqual([])
    expect(await find("amount=50.0000001")).toEqual([])
    expect(await find("amount=80")).toEqual([dollars.id])
  })

  it("hides offers that are withdrawn or cannot give their minimum", async () => {
    const left = (availableAmount: string) => createOffer({ availableAmount })
    await left("0")
    await left("9.9999999")
    await createOffer({ status: "WITHDRAWN" })
    const enough = await left("10")

    expect(await idsOf(buyer, "direction=SELL")).toEqual([enough.id])
    // Within its limits, but not any more within what is left.
    expect(await idsOf(buyer, "direction=SELL&amount=20")).toEqual([])
  })

  it("gives every offer once, in pages", async () => {
    const created: string[] = []
    for (let index = 0; index < 41; index++) {
      created.unshift((await createOffer({ authorId: seller.userId })).id)
    }
    const first = await search(buyer, "direction=SELL")
    // The cursor works even when its offer is gone.
    await withdrawAs(seller, first.nextCursor ?? "")
    const second = await search(
      buyer,
      `direction=SELL&cursor=${first.nextCursor}`
    )
    const third = await search(
      buyer,
      `direction=SELL&cursor=${second.nextCursor}`
    )

    const pages = [first, second, third].map(({ offers }) =>
      offers.map(({ id }) => id)
    )
    expect(pages.map(({ length }) => length)).toEqual([20, 20, 1])
    expect(pages.flat()).toEqual(created)
    expect(third.nextCursor).toBeNull()
  })

  it.each([
    "",
    "?direction=TRADE",
    "?direction=SELL&currency=XXX",
    "?direction=SELL&amount=-1",
    "?direction=SELL&cursor=1",
  ])("refuses the query %j", async (query) => {
    const response = await market(request(buyer, { query }), none)
    expect(response.status).toBe(400)
  })
})

describe("one offer", () => {
  it("answers the same 404 for unknown, malformed, and withdrawn ones of others", async () => {
    const offer = await createOffer({
      authorId: seller.userId,
      status: "WITHDRAWN",
    })
    for (const id of [offer.id, randomUUID(), "x"]) {
      const response = await read(request(buyer), at(id))
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ code: "OFFER_NOT_FOUND" })
    }
    const own = await read(request(seller), at(offer.id))
    expect(await own.json()).toMatchObject({ situation: "WITHDRAWN" })
  })
})

describe("my offers", () => {
  it("lists every own offer, with its situation and orders", async () => {
    const authorId = seller.userId
    const active = await createOffer({ authorId })
    const soldOut = await createOffer({ authorId, availableAmount: "5" })
    await createOffer({ authorId, status: "WITHDRAWN" })
    await createOffer({ authorId: buyer.userId })
    await createOrder({ offerId: soldOut.id })
    await createOrder({ offerId: soldOut.id })

    const response = await listMine(request(seller), none)
    const { offers } = (await response.json()) as { offers: object[] }

    expect(offers).toEqual([
      expect.objectContaining({ situation: "WITHDRAWN", orderCount: 0 }),
      expect.objectContaining({
        id: soldOut.id,
        situation: "SOLD_OUT",
        orderCount: 2,
      }),
      expect.objectContaining({
        id: active.id,
        situation: "ACTIVE",
        orderCount: 0,
      }),
    ])
  })
})

describe("withdrawing", () => {
  it("is only for the author, and final", async () => {
    const { id } = await createOffer({ authorId: seller.userId })

    const refused = await withdrawAs(buyer, id)
    expect(refused.status).toBe(404)
    expect(await idsOf(buyer, "direction=SELL")).toEqual([id])

    expect((await withdrawAs(seller, id)).status).toBe(204)
    expect(await idsOf(buyer, "direction=SELL")).toEqual([])
    const { withdrawnAt } = await db.offer.findUniqueOrThrow({ where: { id } })
    expect(withdrawnAt).toBeInstanceOf(Date)

    const again = await withdrawAs(seller, id)
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({
      code: "OFFER_ALREADY_WITHDRAWN",
    })
    const after = await db.offer.findUniqueOrThrow({ where: { id } })
    expect(after.withdrawnAt).toEqual(withdrawnAt)
  })

  it("does not change its orders", async () => {
    const offer = await createOffer({ authorId: seller.userId })
    const order = await createOrder({ offerId: offer.id })
    await withdrawAs(seller, offer.id)
    expect(
      await db.order.findUniqueOrThrow({ where: { id: order.id } })
    ).toEqual(order)
  })

  it("records who tried, also when it is refused", async () => {
    const { id } = await createOffer({ authorId: seller.userId })
    await withdrawAs(buyer, id)
    await withdrawAs(seller, id)

    const entries = await db.auditLog.findMany({
      where: { entityId: id },
      orderBy: { createdAt: "asc" },
    })
    expect(entries).toEqual([
      expect.objectContaining({ actorId: buyer.userId, outcome: "REJECTED" }),
      expect.objectContaining({ actorId: seller.userId, outcome: "SUCCESS" }),
    ])
  })
})

describe("at the same time", () => {
  const amount = (value: string) => value as DecimalAmount
  const reserve = (id: string, value: string) =>
    db.$transaction((tx) => reserveLiquidity(tx, id, amount(value)))
  const availableOf = async (id: string) =>
    (
      await db.offer.findUniqueOrThrow({ where: { id } })
    ).availableAmount.toFixed()

  it("OD-B08: orders never take more than there is", async () => {
    const { id } = await createOffer()
    const results = await Promise.all(
      Array.from({ length: 12 }, () => reserve(id, "30"))
    )
    expect(results.filter(Boolean)).toHaveLength(3)
    expect(await availableOf(id)).toBe("10")
  })

  it("an order takes nothing from an offer that cannot give it", async () => {
    const { id } = await createOffer()
    expect(await reserve(id, "9.9999999")).toBe(false)
    expect(await reserve(id, "50.0000001")).toBe(false)
    const gone = await createOffer({ status: "WITHDRAWN" })
    expect(await reserve(gone.id, "20")).toBe(false)
    expect([await availableOf(id), await availableOf(gone.id)]).toEqual([
      "100",
      "100",
    ])
  })

  it("an order that fails later gives its amount back", async () => {
    const { id } = await createOffer()
    await expect(
      db.$transaction(async (tx) => {
        await reserveLiquidity(tx, id, amount("30"))
        throw new Error("The order was not created")
      })
    ).rejects.toThrow("not created")
    expect(await availableOf(id)).toBe("100")
  })

  it("an account is not archived while an offer that uses it is published", async () => {
    const accountId = await addAccount(seller)
    let archiving: Promise<Response> | undefined

    await db.$transaction(async (tx) => {
      await lockPaymentAccounts(tx, seller.userId, [accountId])
      archiving = archiveAccount(
        request(seller, { method: "POST" }),
        at(accountId)
      )
      // Until the archive waits for the lock.
      await vi.waitFor(async () => {
        const [row] = await db.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
        expect(row?.waiting).toBe(1)
      })
      await tx.offer.create({
        data: {
          ...conditions,
          authorId: seller.userId,
          direction: "SELL",
          assetCode: "USDC",
          assetIssuer: serverEnv.escrow.asset.issuer,
          availableAmount: "100",
          paymentMethods: {
            create: { methodCode: "SEPA", paymentAccountId: accountId },
          },
        },
      })
    })

    expect((await archiving)?.status).toBe(409)
  })

  it("publishing and archiving never leave an archived account in an active offer", async () => {
    for (let round = 0; round < 15; round++) {
      const accountId = await addAccount(seller)
      const [offer, archive] = await Promise.all([
        post(seller, sale(accountId)),
        archiveAccount(request(seller, { method: "POST" }), at(accountId)),
      ])
      expect([offer.status, archive.status].sort()).toEqual(
        offer.status === 201 ? [201, 409] : [204, 409]
      )
    }
  })
})

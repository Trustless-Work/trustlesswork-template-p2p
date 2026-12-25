import { randomBytes, randomUUID } from "node:crypto"
import { StrKey } from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as listMarket } from "@/app/api/offers/route"
import { GET as readOffer } from "@/app/api/offers/[id]/route"
import { GET as listOwnOffers } from "@/app/api/offers/mine/route"
import { GET as listOrders } from "@/app/api/orders/route"
import { GET as readOrder } from "@/app/api/orders/[id]/route"
import { GET as readDeposit } from "@/app/api/orders/[id]/deposit/route"
import { GET as readEscrow } from "@/app/api/orders/[id]/escrow/route"
import { GET as listEvidence } from "@/app/api/orders/[id]/evidence/route"
import { ORDER_STATES, type OrderState } from "@/domain/order"
import { paymentReference } from "@/domain/payment-details"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import {
  createOffer,
  createOrder,
  createTransition,
} from "@/lib/db/testing/records"
import { encrypt } from "@/lib/encryption"
import { serverEnv } from "@/lib/env/server"
import { trustlessWork } from "@/lib/trustless-work/client"
import detailAnswer from "@/lib/trustless-work/fixtures/escrow-detail-released.json"
import onChainAnswer from "@/lib/trustless-work/fixtures/onchain-escrow-released.json"
import {
  escrowDetailSchema,
  onChainEscrowSchema,
} from "@/lib/trustless-work/schemas"
import { REVEAL } from "@/server/payment-details"

import { GET as readDetails } from "./route"

vi.mock("@/lib/trustless-work/client", () => ({ trustlessWork: vi.fn() }))

interface Person {
  userId: string
  token: string
  address: string
}

let buyer: Person
let seller: Person
let stranger: Person
let arbiter: Person
/** Unique per test, so a match can only come from this order. */
let holder: string
let iban: string

const at = (id: string) => ({ params: Promise.resolve({ id }) })
const get = (path: string, token?: string) =>
  new NextRequest(`http://localhost:3000${path}`, {
    headers: token ? { cookie: `p2p_session=${token}` } : {},
  })

async function person(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token, address: session.walletAddress }
}

const detailsOf = (token: string | undefined, id: string) =>
  readDetails(get(`/api/orders/${id}/payment-details`, token), at(id))

/**
 * A SELL offer paid in a real account of the seller, and an order of it whose frozen copy holds the
 * same details, with an escrow and one IN_DISPUTE transition (so the arbiter can read the order).
 */
async function tradeIn(
  state: OrderState,
  frozen = JSON.stringify({ holder, iban })
) {
  const details = JSON.stringify({ holder, iban })
  const account = await db.paymentAccount.create({
    data: {
      userId: seller.userId,
      methodCode: "SEPA",
      fiatCurrency: "EUR",
      label: "Main",
      detailsCiphertext: encrypt(details, {
        table: "PaymentAccount",
        field: "detailsCiphertext",
        ownerId: seller.userId,
      }),
    },
  })
  const offer = await createOffer({ authorId: seller.userId })
  await db.offerPaymentMethod.create({
    data: {
      offerId: offer.id,
      methodCode: "SEPA",
      paymentAccountId: account.id,
    },
  })
  // Conditions are frozen once written (BR-07): the copy goes in with the order.
  const order = await createOrder({
    offerId: offer.id,
    buyerId: buyer.userId,
    sellerId: seller.userId,
    buyerAddress: buyer.address,
    sellerAddress: seller.address,
    state,
    paymentDeadlineAt: new Date(Date.now() + 600_000),
    paymentDetailsCiphertext: encrypt(frozen, {
      table: "Order",
      field: "paymentDetailsCiphertext",
      ownerId: seller.userId,
    }),
  })
  await createTransition(order, { sequence: 1, toState: "IN_DISPUTE" })
  await db.escrow.create({
    data: {
      orderId: order.id,
      contractId: StrKey.encodeContract(randomBytes(32)),
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })
  return { order, offer }
}

const logged = () =>
  [console.info, console.warn, console.error]
    .flatMap((spy) => vi.mocked(spy).mock.calls)
    .map((args) => args.join(" "))
    .join("\n")

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.mocked(trustlessWork).mockReturnValue({
    readEscrow: vi
      .fn()
      .mockResolvedValue(escrowDetailSchema.parse(detailAnswer)),
    readOnChainEscrow: vi
      .fn()
      .mockResolvedValue(onChainEscrowSchema.parse(onChainAnswer)),
  } as never)
  ;[buyer, seller, stranger, arbiter] = await Promise.all([
    person(),
    person(),
    person(),
    person(),
  ])
  vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
    arbiter.address as never
  )
  holder = `Holder ${randomUUID()}`
  iban = `DE89${randomBytes(9).toString("hex").replace(/\D/g, "7")}`
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("GET /api/orders/[id]/payment-details (contract §1)", () => {
  it.each(ORDER_STATES)("each actor in %s", async (state) => {
    const { order } = await tradeIn(state)
    const buyerSees = ["IN_CUSTODY", "PAYMENT_MARKED", "IN_DISPUTE"].includes(
      state
    )

    const answers = {
      buyer: await detailsOf(buyer.token, order.id),
      seller: await detailsOf(seller.token, order.id),
      stranger: await detailsOf(stranger.token, order.id),
      arbiter: await detailsOf(arbiter.token, order.id),
      nobody: await detailsOf(undefined, order.id),
    }

    expect(
      Object.fromEntries(
        Object.entries(answers).map(([who, { status }]) => [who, status])
      )
    ).toEqual({
      buyer: buyerSees ? 200 : 409,
      seller: state === "CREATED" ? 409 : 200,
      stranger: 404,
      arbiter: 404,
      nobody: 401,
    })
    for (const response of [answers.buyer, answers.seller]) {
      const text = await response.clone().text()
      if (response.status === 200) {
        expect(response.headers.get("cache-control")).toBe("no-store")
        expect(text).toContain(iban)
        expect(JSON.parse(text)).toMatchObject({
          reference: paymentReference(order.id),
        })
      } else {
        expect(text).not.toContain(iban)
      }
    }
    for (const response of [answers.stranger, answers.arbiter]) {
      expect(await response.json()).toMatchObject({ code: "ORDER_NOT_FOUND" })
    }
    expect(
      await db.auditLog.count({
        where: { action: REVEAL, entityId: order.id },
      })
    ).toBe(buyerSees ? 1 : 0)
    expect(logged()).not.toContain(iban)
    expect(logged()).not.toContain(holder)
  })

  it("a malformed or unknown id is the same 404", async () => {
    for (const id of ["x", randomUUID()]) {
      const response = await detailsOf(buyer.token, id)
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ code: "ORDER_NOT_FOUND" })
    }
  })

  it("a copy that cannot be read: 500 without the details, in the answer or the logs", async () => {
    const { order } = await tradeIn("IN_CUSTODY", `{"iban":"${iban}"`)

    const response = await detailsOf(buyer.token, order.id)

    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain(iban)
    expect(logged()).not.toContain(iban)
    expect(
      await db.auditLog.count({
        where: { action: REVEAL, entityId: order.id },
      })
    ).toBe(0)
  })
})

describe("SC-005: no route returns the details where it must not, searched by value", () => {
  it("FR-002: the payment-details route itself in CREATED, for every actor", async () => {
    const { order } = await tradeIn("CREATED")

    for (const token of [
      buyer.token,
      seller.token,
      stranger.token,
      arbiter.token,
      undefined,
    ]) {
      const response = await detailsOf(token, order.id)
      const text = await response.text()
      expect(response.status).toBeGreaterThanOrEqual(400)
      expect(text).not.toContain(iban)
      expect(text).not.toContain(holder)
    }
    expect(logged()).not.toContain(iban)
  })

  it.each(ORDER_STATES)("in %s, for every reader", async (state) => {
    const { order, offer } = await tradeIn(state)
    const orderPath = `/api/orders/${order.id}`
    const readers = [buyer, seller, stranger, arbiter]

    const routes = [
      (token: string) =>
        listMarket(
          get("/api/offers?direction=SELL&currency=EUR", token),
          {} as never
        ),
      (token: string) =>
        readOffer(get(`/api/offers/${offer.id}`, token), at(offer.id)),
      (token: string) =>
        listOwnOffers(get("/api/offers/mine", token), {} as never),
      (token: string) => listOrders(get("/api/orders", token), {} as never),
      (token: string) => readOrder(get(orderPath, token), at(order.id)),
      (token: string) =>
        readEscrow(get(`${orderPath}/escrow`, token), at(order.id)),
      (token: string) =>
        readDeposit(get(`${orderPath}/deposit`, token), at(order.id)),
      (token: string) =>
        listEvidence(get(`${orderPath}/evidence`, token), at(order.id)),
    ]

    let read = 0
    for (const route of routes) {
      for (const { token } of readers) {
        const response = await route(token)
        const text = await response.text()
        if (response.status === 200) read += 1
        expect(text).not.toContain(iban)
        expect(text).not.toContain(holder)
      }
    }
    // The routes answered, so the search ran on real content.
    expect(read).toBeGreaterThanOrEqual(routes.length * 2)
    expect(logged()).not.toContain(iban)
    expect(logged()).not.toContain(holder)
  })
})

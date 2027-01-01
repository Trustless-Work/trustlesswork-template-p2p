import { randomUUID } from "node:crypto"
import { Keypair } from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as accept } from "@/app/api/offers/[id]/orders/route"
import { POST as withdraw } from "@/app/api/offers/[id]/withdraw/route"
import { POST as publish } from "@/app/api/offers/route"
import { PATCH as editAccount } from "@/app/api/payment-accounts/[id]/route"
import { POST as archiveAccount } from "@/app/api/payment-accounts/[id]/archive/route"
import { POST as createAccount } from "@/app/api/payment-accounts/route"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import {
  createEscrowTransaction,
  createMovement,
  createOrder,
  createTransition,
} from "@/lib/db/testing/records"
import { decrypt } from "@/lib/encryption"
import { serverEnv } from "@/lib/env/server"
import { readWallet } from "@/lib/stellar-network"
import type { Order } from "@/generated/prisma/client"
import type { OrderDetail, OrderPage } from "@/server/orders"

import { GET as read } from "./[id]/route"
import { GET as list } from "./route"

vi.mock("@/lib/stellar-network", () => ({ readWallet: vi.fn() }))

interface Person {
  userId: string
  token: string
  address: string
}

const DETAILS = { holder: "Ana Pérez", iban: "DE89370400440532013000" }
const PRIVATE =
  /DE89|0532|Ana|Savings|payment(Account|Details)|buyerId|sellerId/
const READY = { exists: true, xlm: "10", hasTrustline: true, assetBalance: "0" }
const none = { params: Promise.resolve({}) }
const at = (id: string) => ({ params: Promise.resolve({ id }) })

let author: Person
let taker: Person

async function newPerson(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token, address: session.walletAddress }
}

function request(
  { token }: Person,
  method = "GET",
  body?: unknown,
  query = ""
) {
  return new NextRequest(`http://localhost:3000/api/orders${query}`, {
    method,
    headers: {
      origin: "http://localhost:3000",
      cookie: `p2p_session=${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function addAccount(owner: Person, details = DETAILS): Promise<string> {
  const body = {
    methodCode: "SEPA",
    fiatCurrency: "EUR",
    label: "Savings",
    details,
  }
  const response = await createAccount(request(owner, "POST", body), none)
  return ((await response.json()) as { id: string }).id
}

async function offer(
  direction: "SELL" | "BUY",
  paymentAccountId: string | null = null,
  totalAmount = "100"
): Promise<string> {
  const body = {
    direction,
    fiatCurrency: "EUR",
    price: "0.92",
    minAmount: "10",
    maxAmount: "50",
    totalAmount,
    paymentWindowMinutes: 30,
    paymentMethods: [{ methodCode: "SEPA", paymentAccountId }],
  }
  const response = await publish(request(author, "POST", body), none)
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

const newOrder = (overrides: object = {}) => ({
  idempotencyKey: randomUUID(),
  assetAmount: "50",
  paymentMethodCode: "SEPA",
  paymentAccountId: null,
  platformFeePercent: "1",
  ...overrides,
})

const take = (offerId: string, body: object = newOrder(), person = taker) =>
  accept(request(person, "POST", body), at(offerId))

async function taken(offerId: string, body: object = newOrder()) {
  const response = await take(offerId, body)
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

async function refused(response: Response, status: number, code: string) {
  expect(await response.json()).toMatchObject({ code })
  expect(response.status).toBe(status)
}

const availableOf = async (id: string) =>
  (
    await db.offer.findUniqueOrThrow({ where: { id } })
  ).availableAmount.toFixed()

const ordersOf = (offerId: string) => db.order.count({ where: { offerId } })

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  vi.mocked(readWallet).mockResolvedValue(READY)
  // Not the escrow settings of the .env: each test chooses.
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(null)
  author = await newPerson()
  taker = await newPerson()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("accepting", () => {
  it("a sell offer: the taker buys, and everything is frozen", async () => {
    const accountId = await addAccount(author)
    const offerId = await offer("SELL", accountId)
    const start = Date.now()
    const id = await taken(offerId)

    const order = await db.order.findUniqueOrThrow({
      where: { id },
      include: { transitions: true },
    })
    expect(order).toMatchObject({
      offerId,
      state: "CREATED",
      version: 0,
      buyerId: taker.userId,
      buyerAddress: taker.address,
      sellerId: author.userId,
      sellerAddress: author.address,
      assetCode: "USDC",
      assetIssuer: serverEnv.escrow.asset.issuer,
      fiatCurrency: "EUR",
      paymentMethodCode: "SEPA",
      paymentWindowMinutes: 30,
    })
    expect(
      [
        order.assetAmount,
        order.fiatAmount,
        order.price,
        order.protocolFeePercent,
        order.platformFeePercent,
        order.estimatedNetAmount,
      ].map((value) => value.toFixed())
    ).toEqual(["50", "46", "0.92", "0.3", "1", "49.35"])
    const minutes = (order.depositDeadlineAt.getTime() - start) / 60_000
    expect(Math.round(minutes)).toBe(15)
    expect(order.transitions).toEqual([
      expect.objectContaining({
        sequence: 0,
        fromState: null,
        toState: "CREATED",
        actorRole: "BUYER",
        actorId: taker.userId,
        reason: "OFFER_ACCEPTED",
      }),
    ])
    expect(await availableOf(offerId)).toBe("50")
    expect(
      JSON.parse(
        decrypt(order.paymentDetailsCiphertext, {
          table: "Order",
          field: "paymentDetailsCiphertext",
          ownerId: author.userId,
        })
      )
    ).toEqual(DETAILS)
  })

  it("a buy offer: the taker sells, and is paid in the account they choose", async () => {
    const offerId = await offer("BUY")
    const paymentAccountId = await addAccount(taker)
    const id = await taken(offerId, newOrder({ paymentAccountId }))

    expect(
      await db.order.findUniqueOrThrow({
        where: { id },
        include: { transitions: true },
      })
    ).toMatchObject({
      buyerId: author.userId,
      sellerId: taker.userId,
      transitions: [{ actorRole: "SELLER", actorId: taker.userId }],
    })
    expect(vi.mocked(readWallet).mock.lastCall?.[0]).toBe(author.address)
  })

  it("BR-07: later changes to the offer, the account and the fee do not change it", async () => {
    const accountId = await addAccount(author)
    const offerId = await offer("SELL", accountId)
    const id = await taken(offerId)
    const before = await db.order.findUniqueOrThrow({ where: { id } })

    const edited = await editAccount(
      request(author, "PATCH", {
        label: "Other",
        details: { holder: "Eva", iban: "ES9121000418450200051332" },
      }),
      at(accountId)
    )
    const gone = await withdraw(request(author, "POST"), at(offerId))
    const archived = await archiveAccount(
      request(author, "POST"),
      at(accountId)
    )
    expect([edited, gone, archived].map(({ ok }) => ok)).toEqual([
      true,
      true,
      true,
    ])
    vi.spyOn(serverEnv.escrow, "platformFeePercent", "get").mockReturnValue("9")

    expect(await db.order.findUniqueOrThrow({ where: { id } })).toEqual(before)
    const detail = await read(request(taker), at(id))
    expect(await detail.json()).toMatchObject({
      platformFeePercent: "1",
      platformFee: "0.5000000",
      estimatedNetAmount: "49.35",
    })
  })
})

describe("refusing", () => {
  it.each([
    ["9.9999999", "AMOUNT_OUT_OF_LIMITS"],
    ["50.0000001", "AMOUNT_OUT_OF_LIMITS"],
  ])("%s of an offer from 10 to 50", async (assetAmount, code) => {
    const offerId = await offer("SELL", await addAccount(author))
    await refused(await take(offerId, newOrder({ assetAmount })), 409, code)
    expect(await ordersOf(offerId)).toBe(0)
    expect(await availableOf(offerId)).toBe("100")
  })

  it("more than what is left, and an offer without anything left", async () => {
    const offerId = await offer("SELL", await addAccount(author), "95")
    await taken(offerId)
    await refused(await take(offerId), 409, "NOT_ENOUGH_LIQUIDITY")
    await taken(offerId, newOrder({ assetAmount: "40" }))
    await refused(await take(offerId), 409, "OFFER_SOLD_OUT")
  })

  it("the own offer, the arbiter, and an offer that is gone", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    await refused(await take(offerId, newOrder(), author), 409, "OWN_OFFER")

    const arbiter = vi.spyOn(serverEnv.escrow, "arbiterAddress", "get")
    arbiter.mockReturnValue(taker.address as never)
    await refused(await take(offerId), 403, "ARBITER_CANNOT_TRADE")
    // The author became the arbiter after publishing.
    arbiter.mockReturnValue(author.address as never)
    await refused(await take(offerId), 409, "OFFER_UNAVAILABLE")
    arbiter.mockReturnValue(undefined)

    await withdraw(request(author, "POST"), at(offerId))
    for (const id of [offerId, randomUUID(), "x"]) {
      await refused(await take(id), 404, "OFFER_NOT_FOUND")
    }
    expect(await ordersOf(offerId)).toBe(0)
  })

  it("a method that the offer does not have, and a fee that was not shown", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    await refused(
      await take(offerId, newOrder({ paymentMethodCode: "WISE" })),
      409,
      "PAYMENT_METHOD_UNAVAILABLE"
    )
    await refused(
      await take(offerId, newOrder({ platformFeePercent: "0.5" })),
      409,
      "FEES_CHANGED"
    )
  })

  it("an account that is missing, foreign, archived, or of another method", async () => {
    const offerId = await offer("BUY")
    const archived = await addAccount(taker)
    await archiveAccount(request(taker, "POST"), at(archived))
    const wise = await createAccount(
      request(taker, "POST", {
        methodCode: "WISE",
        fiatCurrency: "EUR",
        label: "Savings",
        details: { holder: "Ana Pérez", email: "ana@example.com" },
      }),
      none
    )
    const { id: otherMethod } = (await wise.json()) as { id: string }

    for (const paymentAccountId of [
      null,
      await addAccount(author),
      archived,
      otherMethod,
    ]) {
      await refused(
        await take(offerId, newOrder({ paymentAccountId })),
        409,
        "PAYMENT_ACCOUNT_UNAVAILABLE"
      )
    }
    expect(await availableOf(offerId)).toBe("100")
  })

  it("a buyer who cannot receive the asset, or cannot be checked", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    vi.mocked(readWallet).mockResolvedValueOnce({
      ...READY,
      hasTrustline: false,
    })
    await refused(await take(offerId), 409, "BUYER_TRUSTLINE_MISSING")
    vi.mocked(readWallet).mockRejectedValueOnce(new Error("offline"))
    await refused(await take(offerId), 503, "STELLAR_UNAVAILABLE")
    expect(await availableOf(offerId)).toBe("100")
  })

  it("a party that is a platform wallet, with the escrow settings", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    const wallets = {
      platform: Keypair.random().publicKey(),
      settlementResolver: Keypair.random().publicKey(),
      admin: Keypair.random().publicKey(),
      arbiter: Keypair.random().publicKey(),
    }
    const settings = vi.spyOn(serverEnv.escrow, "platformAddresses", "get")
    for (const role of ["platform", "settlementResolver", "admin"] as const) {
      settings.mockReturnValue({ ...wallets, [role]: taker.address } as never)
      await refused(await take(offerId), 409, "OFFER_UNAVAILABLE")
    }
    expect(await ordersOf(offerId)).toBe(0)
  })

  it("a platform wallet that cannot receive the fee, or cannot be checked", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    const platform = Keypair.random().publicKey()
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue({
      platform,
      settlementResolver: Keypair.random().publicKey(),
      admin: Keypair.random().publicKey(),
      arbiter: Keypair.random().publicKey(),
    } as never)
    const wallet = vi.mocked(readWallet)

    wallet.mockImplementation(async (address) =>
      address === platform ? { ...READY, hasTrustline: false } : READY
    )
    await refused(await take(offerId), 409, "OFFER_UNAVAILABLE")
    wallet.mockImplementation(async (address) => {
      if (address === platform) throw new Error("offline")
      return READY
    })
    await refused(await take(offerId), 503, "STELLAR_UNAVAILABLE")
    expect(await availableOf(offerId)).toBe("100")

    wallet.mockResolvedValue(READY)
    await taken(offerId)
    expect(wallet.mock.calls.map(([address]) => address)).toContain(platform)
  })

  it("a request from another site", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    const foreign = request(taker, "POST", newOrder())
    foreign.headers.set("origin", "https://example.com")
    await refused(await accept(foreign, at(offerId)), 403, "ORIGIN_NOT_ALLOWED")
  })

  it("a body without a key or with a wrong amount", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    for (const wrong of [
      { idempotencyKey: "1" },
      { assetAmount: "0" },
      { assetAmount: 50 },
      { paymentAccountId: "1" },
    ]) {
      expect((await take(offerId, newOrder(wrong))).status).toBe(400)
    }
  })

  it("leaves who tried in the audit log, with the offer", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    await take(offerId, newOrder({ assetAmount: "1" }))
    expect(
      await db.auditLog.findFirst({
        where: { actorId: taker.userId, action: "order.create" },
      })
    ).toMatchObject({
      outcome: "REJECTED",
      errorCode: "AMOUNT_OUT_OF_LIMITS",
      metadata: { offerId },
    })
  })
})

describe("repeating a request", () => {
  it("gives the first order, also when nothing is left or the offer is gone", async () => {
    const offerId = await offer("SELL", await addAccount(author), "50")
    const body = newOrder()
    const id = await taken(offerId, body)

    expect(await taken(offerId, body)).toBe(id)
    await withdraw(request(author, "POST"), at(offerId))
    expect(await taken(offerId, body)).toBe(id)
    expect(await ordersOf(offerId)).toBe(1)
  })

  it("gives one order when it is sent many times at once", async () => {
    for (let round = 0; round < 5; round++) {
      const offerId = await offer("SELL", await addAccount(author), "50")
      const body = newOrder()
      const ids = await Promise.all(
        [1, 2, 3, 4].map(() => taken(offerId, body))
      )
      expect(new Set(ids).size).toBe(1)
      expect(await ordersOf(offerId)).toBe(1)
      expect(await availableOf(offerId)).toBe("0")
    }
  })

  it("is refused with other content, or by somebody else", async () => {
    const offerId = await offer("BUY")
    const paymentAccountId = await addAccount(taker)
    const other = await addAccount(taker, {
      ...DETAILS,
      iban: "ES9121000418450200051332",
    })
    const body = newOrder({ paymentAccountId, assetAmount: "20" })
    const id = await taken(offerId, body)

    expect(await taken(offerId, body)).toBe(id)
    for (const change of [
      { assetAmount: "30" },
      { paymentMethodCode: "WISE" },
      { paymentAccountId: other },
      { paymentAccountId: null },
    ]) {
      await refused(
        await take(offerId, { ...body, ...change }),
        409,
        "IDEMPOTENCY_KEY_REUSED"
      )
    }
    const stranger = await newPerson()
    await refused(
      await take(offerId, body, stranger),
      409,
      "IDEMPOTENCY_KEY_REUSED"
    )
    expect(await ordersOf(offerId)).toBe(1)
  })
})

describe("at the same time", () => {
  it("OD-B08: orders never take more than there is", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        take(offerId, newOrder({ assetAmount: "30" }))
      )
    )
    const statuses = responses.map(({ status }) => status).sort()
    expect(statuses).toEqual([201, 201, 201, ...Array<number>(7).fill(409)])
    expect(await availableOf(offerId)).toBe("10")
    expect(await ordersOf(offerId)).toBe(3)
  })
})

describe("reading one order", () => {
  const detailOf = async (person: Person, id: string) => {
    const response = await read(request(person), at(id))
    expect(response.status).toBe(200)
    return (await response.json()) as OrderDetail
  }

  it("gives each party their role and actions, and never the payment details", async () => {
    const offerId = await offer("SELL", await addAccount(author))
    const id = await taken(offerId)
    const [buyer, seller] = [
      await detailOf(taker, id),
      await detailOf(author, id),
    ]

    const short = ({ address }: Person) =>
      `${address.slice(0, 4)}…${address.slice(-4)}`
    expect(buyer).toEqual({
      id,
      role: "buyer",
      state: "CREATED",
      assetCode: "USDC",
      assetAmount: "50",
      fiatCurrency: "EUR",
      fiatAmount: "46",
      price: "0.92",
      paymentMethodCode: "SEPA",
      createdAt: expect.any(String),
      deadlineAt: expect.any(String),
      buyer: { displayName: null, shortAddress: short(taker) },
      seller: { displayName: null, shortAddress: short(author) },
      paymentWindowMinutes: 30,
      protocolFeePercent: "0.3",
      platformFeePercent: "1",
      protocolFee: "0.1500000",
      platformFee: "0.5000000",
      estimatedNetAmount: "49.35",
      isSettling: false,
      isHeld: false,
      actions: ["BUYER_CANCELLATION"],
      history: [
        {
          sequence: 0,
          toState: "CREATED",
          actorRole: "BUYER",
          reason: "OFFER_ACCEPTED",
          createdAt: expect.any(String),
          txHash: null,
        },
      ],
      result: null,
      inFlight: null,
      now: expect.any(String),
    })
    expect(seller).toMatchObject({
      role: "seller",
      actions: ["DEPOSIT_VERIFIED", "SELLER_CANCELLATION"],
    })
    const pages = await list(request(author), none)
    const text = JSON.stringify([buyer, seller]) + (await pages.text())
    expect(text).not.toMatch(PRIVATE)
  })

  it("answers the same 404 for foreign, unknown and malformed ones", async () => {
    const { id } = await createOrder()
    for (const each of [id, randomUUID(), "x"]) {
      await refused(
        await read(request(taker), at(each)),
        404,
        "ORDER_NOT_FOUND"
      )
    }
  })

  it("OD-B06: the arbiter reads it once it is or was disputed", async () => {
    vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
      taker.address as never
    )
    const order = await createOrder({ state: "PAYMENT_MARKED", version: 2 })
    expect((await read(request(taker), at(order.id))).status).toBe(404)

    await createTransition(order, { sequence: 3, toState: "IN_DISPUTE" })
    await db.order.update({
      where: { id: order.id },
      data: { state: "IN_DISPUTE", version: 3 },
    })
    expect(await detailOf(taker, order.id)).toMatchObject({
      role: "arbiter",
      actions: ["ARBITER_FOR_BUYER", "ARBITER_FOR_SELLER"],
      deadlineAt: null,
    })
    await db.order.update({
      where: { id: order.id },
      data: { state: "COMPLETED", version: 4 },
    })
    expect(await detailOf(taker, order.id)).toMatchObject({ actions: [] })
    // Not the person who is not the arbiter.
    expect((await read(request(author), at(order.id))).status).toBe(404)
  })
})

describe("the result and the hold", () => {
  const RELEASE = "e".repeat(64)
  const detailOf = async (person: Person, id: string) => {
    const response = await read(request(person), at(id))
    expect(response.status).toBe(200)
    return (await response.json()) as OrderDetail
  }
  /** An order of the taker, as its buyer. */
  const ownOrder = (overrides: object = {}) =>
    createOrder({
      buyerId: taker.userId,
      buyerAddress: taker.address,
      ...overrides,
    })

  it("FR-030: a completed order has gross, both fees and net from its money rows", async () => {
    const order = await ownOrder({ state: "COMPLETED", version: 4 })
    const fund = await createEscrowTransaction(order, { status: "CONFIRMED" })
    const deposit = await createMovement(order, { txHash: fund.txHash })
    const pay = (
      kind: "PAYOUT_TO_BUYER" | "PROTOCOL_FEE" | "PLATFORM_FEE",
      amount: string
    ) =>
      db.moneyMovement.create({
        data: {
          orderId: order.id,
          escrowId: deposit.escrowId,
          kind,
          amount,
          assetCode: order.assetCode,
          assetIssuer: order.assetIssuer,
          fromAddress: deposit.toAddress,
          toAddress: order.buyerAddress,
          txHash: RELEASE,
          ledgerSeq: BigInt(2),
          occurredAt: new Date(),
        },
      })

    // Released, and its rows not read yet: no figure.
    expect((await detailOf(taker, order.id)).result).toMatchObject({
      gross: null,
      net: null,
      transactions: [{ action: "FUND", txHash: fund.txHash }],
    })

    await pay("PAYOUT_TO_BUYER", "49.35")
    await pay("PROTOCOL_FEE", "0.15")
    await pay("PLATFORM_FEE", "0.5")
    expect((await detailOf(taker, order.id)).result).toEqual({
      gross: "50.0000000",
      protocolFee: "0.1500000",
      platformFee: "0.5000000",
      net: "49.3500000",
      excessReturned: "0.0000000",
      transactions: [
        { action: "FUND", txHash: fund.txHash },
        { action: "APPROVE_AND_RELEASE", txHash: RELEASE },
      ],
    })
  })

  it("an open order has no result", async () => {
    const order = await ownOrder({ state: "PAYMENT_MARKED", version: 2 })
    expect((await detailOf(taker, order.id)).result).toBeNull()
  })

  it("F-06: a cancelled order's return, kept apart from a later one; not settling once final", async () => {
    const order = await ownOrder({
      state: "CANCELLED",
      version: 2,
      settlementIntent: "BUYER_CANCELLATION",
      settlementIntentAt: new Date(),
    })
    const dispute = await createEscrowTransaction(order, {
      action: "DISPUTE",
      signerRole: "PLATFORM",
      status: "CONFIRMED",
    })
    const resolve = await createEscrowTransaction(order, {
      action: "RESOLVE_DISPUTE",
      signerRole: "PLATFORM",
      status: "CONFIRMED",
    })
    await createTransition(order, {
      sequence: 2,
      fromState: "IN_CUSTODY",
      toState: "CANCELLED",
      reason: "BUYER_CANCELLATION",
      escrowTransactionId: resolve.id,
    })
    const deposit = await createMovement(order, { amount: "1.2440206" })
    const row = (kind: string, amount: string, txHash: string) =>
      db.moneyMovement.create({
        data: {
          orderId: order.id,
          escrowId: deposit.escrowId,
          kind: kind as "RETURN_TO_SELLER",
          amount,
          assetCode: order.assetCode,
          assetIssuer: order.assetIssuer,
          fromAddress: deposit.toAddress,
          toAddress: order.sellerAddress,
          txHash,
          ledgerSeq: BigInt(3),
          occurredAt: new Date(),
        },
      })

    // Resolved, its rows not read yet: no figure.
    expect(await detailOf(taker, order.id)).toMatchObject({
      isSettling: false,
      actions: [],
      result: { gross: null, net: null, excessReturned: "0.0000000" },
    })

    await row("RETURN_TO_SELLER", "1.2278484", resolve.txHash)
    await row("PROTOCOL_FEE", "0.003732", resolve.txHash)
    await row("PLATFORM_FEE", "0.0124402", resolve.txHash)
    // A late deposit returned by a resolve on the closed order (OD-B26): not the cancellation's.
    const late = "9".repeat(64)
    await row("RETURN_TO_SELLER", "0.01974", late)
    await row("PROTOCOL_FEE", "0.00006", late)
    expect((await detailOf(taker, order.id)).result).toEqual({
      gross: "1.2440206",
      protocolFee: "0.0037320",
      platformFee: "0.0124402",
      net: "1.2278484",
      excessReturned: "0.0197400",
      transactions: [
        { action: "DISPUTE", txHash: dispute.txHash },
        { action: "RESOLVE_DISPUTE", txHash: resolve.txHash },
        { action: "RESOLVE_DISPUTE", txHash: late },
      ],
    })
  })

  it("F-06: a cancellation with no return has no amounts", async () => {
    const order = await ownOrder({
      state: "CANCELLED",
      version: 1,
      settlementIntent: "SELLER_CANCELLATION",
      settlementIntentAt: new Date(),
    })
    await createTransition(order, {
      sequence: 1,
      fromState: "CREATED",
      toState: "CANCELLED",
      reason: "SELLER_CANCELLATION",
    })
    expect(await detailOf(taker, order.id)).toMatchObject({
      isSettling: false,
      result: {
        gross: null,
        protocolFee: null,
        platformFee: null,
        net: null,
        excessReturned: "0.0000000",
        transactions: [],
      },
    })
  })

  it("F-06: settling while not final", async () => {
    const order = await ownOrder({
      state: "IN_CUSTODY",
      version: 1,
      paymentDeadlineAt: new Date(Date.now() + 600_000),
      settlementIntent: "BUYER_CANCELLATION",
      settlementIntentAt: new Date(),
    })
    expect(await detailOf(taker, order.id)).toMatchObject({
      isSettling: true,
      actions: [],
      result: null,
    })
  })

  it("OD-B19: a held order offers no action, and says it is held", async () => {
    const order = await ownOrder({
      state: "IN_CUSTODY",
      version: 1,
      paymentDeadlineAt: new Date(Date.now() + 600_000),
    })
    expect(await detailOf(taker, order.id)).toMatchObject({
      isHeld: false,
      actions: expect.arrayContaining(["PAYMENT_NOTICE"]),
    })

    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "TEST" },
    })
    expect(await detailOf(taker, order.id)).toMatchObject({
      isHeld: true,
      actions: [],
    })
  })
})

describe("the caller's own transaction on its way", () => {
  const detailOf = async (person: Person, id: string) => {
    const response = await read(request(person), at(id))
    expect(response.status).toBe(200)
    return (await response.json()) as OrderDetail
  }
  /** The taker buys from the author. */
  const trade = (state: "IN_CUSTODY" | "PAYMENT_MARKED", version: number) =>
    createOrder({
      state,
      version,
      buyerId: taker.userId,
      buyerAddress: taker.address,
      sellerId: author.userId,
      sellerAddress: author.address,
      paymentDeadlineAt: new Date(Date.now() + 600_000),
      confirmationDeadlineAt: new Date(Date.now() + 600_000),
    })
  const notice = (order: Order, overrides: object = {}) =>
    createEscrowTransaction(order, {
      action: "MARK_PAID",
      signerRole: "BUYER",
      signerAddress: order.buyerAddress,
      requestedById: order.buyerId,
      status: "SUBMITTED",
      submittedAt: new Date(),
      ...overrides,
    })

  it("the buyer's sent notice, to the buyer only, without its XDR", async () => {
    const order = await trade("IN_CUSTODY", 1)
    expect((await detailOf(taker, order.id)).inFlight).toBeNull()

    const sent = await notice(order, { unsignedXdr: "AAAA" })
    const detail = await detailOf(taker, order.id)
    expect(detail.inFlight).toEqual({ id: sent.id, action: "MARK_PAID" })
    expect(JSON.stringify(detail)).not.toContain("AAAA")
    // The other party never gets it.
    expect((await detailOf(author, order.id)).inFlight).toBeNull()
  })

  it("confirmed and not recorded yet still counts; recorded, failed or expired does not", async () => {
    const order = await trade("IN_CUSTODY", 1)
    const sent = await notice(order, {
      status: "CONFIRMED",
      confirmedAt: new Date(),
    })
    expect((await detailOf(taker, order.id)).inFlight).toEqual({
      id: sent.id,
      action: "MARK_PAID",
    })

    await createTransition(order, {
      sequence: 2,
      toState: "PAYMENT_MARKED",
      actorRole: "BUYER",
      actorId: taker.userId,
      reason: "PAYMENT_NOTICE",
      escrowTransactionId: sent.id,
    })
    expect((await detailOf(taker, order.id)).inFlight).toBeNull()

    const other = await trade("IN_CUSTODY", 1)
    await notice(other, { status: "FAILED", failedAt: new Date() })
    await notice(other, { status: "EXPIRED" })
    await notice(other, { status: "BUILT" })
    expect((await detailOf(taker, other.id)).inFlight).toBeNull()
  })

  it("the seller's release, once the order moved on it is not on its way", async () => {
    const order = await trade("PAYMENT_MARKED", 2)
    const release = await createEscrowTransaction(order, {
      action: "APPROVE_AND_RELEASE",
      requestedById: author.userId,
      status: "SUBMITTED",
      submittedAt: new Date(),
    })
    expect((await detailOf(author, order.id)).inFlight).toEqual({
      id: release.id,
      action: "APPROVE_AND_RELEASE",
    })
    expect((await detailOf(taker, order.id)).inFlight).toBeNull()

    await db.order.update({
      where: { id: order.id },
      data: { state: "COMPLETED", version: 3 },
    })
    expect((await detailOf(author, order.id)).inFlight).toBeNull()
  })

  it("never to the arbiter", async () => {
    const order = await trade("PAYMENT_MARKED", 2)
    await notice(order, { status: "CONFIRMED", confirmedAt: new Date() })
    await createTransition(order, { sequence: 3, toState: "IN_DISPUTE" })
    await db.order.update({
      where: { id: order.id },
      data: { state: "IN_DISPUTE", version: 3 },
    })
    const arbiter = await newPerson()
    vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
      arbiter.address as never
    )
    expect(await detailOf(arbiter, order.id)).toMatchObject({
      role: "arbiter",
      inFlight: null,
    })
  })
})

describe("my orders", () => {
  const page = async (query = "") => {
    const response = await list(request(taker, "GET", undefined, query), none)
    expect(response.status).toBe(200)
    return (await response.json()) as OrderPage
  }
  const idsOf = async (query = "") =>
    (await page(query)).orders.map(({ id }) => id)

  async function ownOrders() {
    const later = new Date(Date.now() + 60_000)
    const past = new Date(Date.now() - 60_000)
    const asBuyer = { buyerId: taker.userId }
    const asSeller = { sellerId: taker.userId }
    const orders = [
      [{ ...asBuyer }, false],
      [{ ...asSeller, depositDeadlineAt: later }, true],
      [{ ...asSeller, depositDeadlineAt: past }, false],
      [{ ...asSeller, settlementIntent: "SELLER_CANCELLATION" }, false],
      [{ ...asBuyer, state: "IN_CUSTODY", paymentDeadlineAt: later }, true],
      [{ ...asSeller, state: "IN_CUSTODY", paymentDeadlineAt: later }, false],
      [
        {
          ...asSeller,
          state: "PAYMENT_MARKED",
          confirmationDeadlineAt: later,
        },
        true,
      ],
      [{ ...asBuyer, state: "IN_DISPUTE" }, false],
      [{ ...asBuyer, state: "CANCELLED" }, false],
    ] as const
    const created: { id: string; needsAction: boolean }[] = []
    for (const [overrides, needsAction] of orders) {
      const { id } = await createOrder(overrides)
      created.unshift({ id, needsAction })
    }
    await createOrder()
    return created
  }

  it("splits what needs the action of the user, without losing any", async () => {
    const created = await ownOrders()
    const expected = (needsAction: boolean) =>
      created
        .filter((order) => order.needsAction === needsAction)
        .map(({ id }) => id)

    const all = await page()
    expect(
      all.orders.map(({ id, needsAction }) => ({ id, needsAction }))
    ).toEqual(created)
    expect(await idsOf("?needsAction=true")).toEqual(expected(true))
    expect(await idsOf("?needsAction=false")).toEqual(expected(false))
  })

  it("filters by state and by role", async () => {
    await ownOrders()
    const { orders } = await page("?role=seller&state=CREATED")
    expect(orders).toHaveLength(3)
    for (const order of orders) {
      expect(order).toMatchObject({ role: "seller", state: "CREATED" })
    }
    expect(await idsOf("?role=buyer")).toHaveLength(4)
    expect(await idsOf("?role=buyer&needsAction=true")).toHaveLength(1)
  })

  it("shows the other person", async () => {
    const order = await createOrder({ buyerId: taker.userId })
    const { orders } = await page()
    const { sellerAddress } = order
    expect(orders[0]?.counterparty).toEqual({
      displayName: null,
      shortAddress: `${sellerAddress.slice(0, 4)}…${sellerAddress.slice(-4)}`,
    })
  })

  it("gives every order once, in pages", async () => {
    const created: string[] = []
    for (let index = 0; index < 21; index++) {
      created.unshift((await createOrder({ buyerId: taker.userId })).id)
    }
    const first = await page()
    const second = await page(`?cursor=${first.nextCursor}`)
    expect([first.orders.length, second.orders.length]).toEqual([20, 1])
    expect([...first.orders, ...second.orders].map(({ id }) => id)).toEqual(
      created
    )
    expect(second.nextCursor).toBeNull()
  })

  it.each(["?state=PAID", "?role=arbiter", "?needsAction=1", "?cursor=1"])(
    "refuses the query %s",
    async (query) => {
      const response = await list(request(taker, "GET", undefined, query), none)
      expect(response.status).toBe(400)
    }
  )
})

import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as me } from "@/app/api/me/route"
import { POST as accept } from "@/app/api/offers/[id]/orders/route"
import { POST as publish } from "@/app/api/offers/route"
import { POST as createAccount } from "@/app/api/payment-accounts/route"
import type { TransitionReason } from "@/generated/prisma/enums"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createOrder, createTransition } from "@/lib/db/testing/records"
import { serverEnv } from "@/lib/env/server"
import { readWallet } from "@/lib/stellar-network"

vi.mock("@/lib/stellar-network", () => ({ readWallet: vi.fn() }))

/** OD-B24, FR-012, SC-008 (T021): the buyer pause, through the real routes. */

interface Person {
  userId: string
  token: string
}

const HOUR = 3_600_000
const READY = { exists: true, xlm: "10", hasTrustline: true, assetBalance: "0" }
const none = { params: Promise.resolve({}) }
const at = (id: string) => ({ params: Promise.resolve({ id }) })
const PAUSED =
  "You cancelled or let time run out on 3 orders in 24 hours. You can buy again later."

let author: Person
let taker: Person
/** The frozen clock of the test: the third cancellation is 24 h − 1 s before it. */
let base: number

async function newPerson(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token }
}

function request({ token }: Person, method = "GET", body?: unknown) {
  return new NextRequest("http://localhost:3000/api/test", {
    method,
    headers: {
      origin: "http://localhost:3000",
      cookie: `p2p_session=${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function addAccount(owner: Person): Promise<string> {
  const body = {
    methodCode: "SEPA",
    fiatCurrency: "EUR",
    label: "Savings",
    details: { holder: "e2e-cancel-order", iban: "DE89370400440532013000" },
  }
  const response = await createAccount(request(owner, "POST", body), none)
  return ((await response.json()) as { id: string }).id
}

async function offer(
  by: Person,
  direction: "SELL" | "BUY",
  paymentAccountId: string | null = null
): Promise<string> {
  const response = await publish(
    request(by, "POST", {
      direction,
      fiatCurrency: "EUR",
      price: "0.92",
      minAmount: "10",
      maxAmount: "50",
      totalAmount: "100",
      paymentWindowMinutes: 30,
      paymentMethods: [{ methodCode: "SEPA", paymentAccountId }],
    }),
    none
  )
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

const take = (
  offerId: string,
  by: Person,
  paymentAccountId: string | null = null
) =>
  accept(
    request(by, "POST", {
      idempotencyKey: randomUUID(),
      assetAmount: "50",
      paymentMethodCode: "SEPA",
      paymentAccountId,
      platformFeePercent: "1",
    }),
    at(offerId)
  )

const availableOf = async (id: string) =>
  (
    await db.offer.findUniqueOrThrow({ where: { id } })
  ).availableAmount.toFixed()

interface Cancelled {
  readonly hoursBefore: number
  readonly role?: "buyer" | "seller"
  readonly reason?: TransitionReason
  readonly reachedCustody?: boolean
}

/** A cancelled order of `who`, accepted `hoursBefore` the base clock, with its history. */
async function cancelled(
  who: Person,
  {
    hoursBefore,
    role = "buyer",
    reason = "BUYER_CANCELLATION",
    reachedCustody = true,
  }: Cancelled
) {
  const order = await createOrder({
    ...(role === "buyer" ? { buyerId: who.userId } : { sellerId: who.userId }),
    state: "CANCELLED",
    settlementIntent:
      reason === "DEPOSIT_TIMEOUT" ||
      reason === "PAYMENT_TIMEOUT" ||
      reason === "BUYER_CANCELLATION" ||
      reason === "SELLER_CANCELLATION"
        ? reason
        : null,
    settlementIntentAt: new Date(base - hoursBefore * HOUR),
  })
  await createTransition(order)
  if (reachedCustody) {
    await createTransition(order, {
      sequence: 1,
      fromState: "CREATED",
      toState: "IN_CUSTODY",
      actorRole: "SELLER",
      actorId: order.sellerId,
      reason: "DEPOSIT_VERIFIED",
    })
  }
  await createTransition(order, {
    sequence: 2,
    fromState: reachedCustody ? "IN_CUSTODY" : "CREATED",
    toState: "CANCELLED",
    actorRole: "PLATFORM",
    actorId: null,
    reason,
  })
}

/** Three counted cancellations: the third at base − 24 h + 1 s, so the pause ends at base + 1 s. */
async function pause(who: Person) {
  await cancelled(who, { hoursBefore: 30 })
  await cancelled(who, { hoursBefore: 26, reason: "PAYMENT_TIMEOUT" })
  await cancelled(who, { hoursBefore: 24 - 1 / 3600 })
}

const pauseEnd = () => new Date(base + 1000)

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  base = Date.now()
  vi.useFakeTimers({ toFake: ["Date"], now: base })
  vi.mocked(readWallet).mockResolvedValue(READY)
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(null)
  author = await newPerson()
  taker = await newPerson()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("a paused buyer accepts a sell offer", () => {
  it("1 s before the end: 409 BUYER_PAUSED, no order, no liquidity taken; at the end: 201", async () => {
    const offerId = await offer(author, "SELL", await addAccount(author))
    await pause(taker)
    vi.setSystemTime(base)

    const refused = await take(offerId, taker)

    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({
      code: "BUYER_PAUSED",
      message: PAUSED,
    })
    expect(await availableOf(offerId)).toBe("100")
    expect(await db.order.count({ where: { offerId } })).toBe(0)

    vi.setSystemTime(pauseEnd())
    expect((await take(offerId, taker)).status).toBe(201)
    expect(await availableOf(offerId)).toBe("50")
  })

  it("two accepts at once: both refused, nothing taken", async () => {
    const offerId = await offer(author, "SELL", await addAccount(author))
    await pause(taker)

    const answers = await Promise.all([
      take(offerId, taker),
      take(offerId, taker),
    ])

    expect(answers.map(({ status }) => status)).toEqual([409, 409])
    expect(await availableOf(offerId)).toBe("100")
    expect(await db.order.count({ where: { offerId } })).toBe(0)
  })

  it.each<[string, Cancelled]>([
    ["in CREATED", { hoursBefore: 1, reachedCustody: false }],
    ["as seller", { hoursBefore: 1, role: "seller" }],
    ["by the seller", { hoursBefore: 1, reason: "SELLER_CANCELLATION" }],
    [
      "by the deposit time limit",
      { hoursBefore: 1, reason: "DEPOSIT_TIMEOUT" },
    ],
    ["more than 24 h before the first", { hoursBefore: 54 + 1 / 3600 }],
  ])("a third cancellation %s does not count: 201", async (_, third) => {
    const offerId = await offer(author, "SELL", await addAccount(author))
    await cancelled(taker, { hoursBefore: 30 })
    await cancelled(taker, { hoursBefore: 26, reason: "PAYMENT_TIMEOUT" })
    await cancelled(taker, third)

    expect((await take(offerId, taker)).status).toBe(201)
  })
})

describe("selling and the other party", () => {
  it("a paused user still sells: accepting a buy offer is 201", async () => {
    const offerId = await offer(author, "BUY")
    await pause(taker)

    expect((await take(offerId, taker, await addAccount(taker))).status).toBe(
      201
    )
  })

  it("a paused user's buy offer: its taker gets only OFFER_UNAVAILABLE, never the pause", async () => {
    const offerId = await offer(author, "BUY")
    await pause(author)

    const refused = await take(offerId, taker, await addAccount(taker))

    expect(refused.status).toBe(409)
    const answer = JSON.stringify(await refused.json())
    expect(JSON.parse(answer)).toMatchObject({ code: "OFFER_UNAVAILABLE" })
    expect(answer).not.toMatch(/pause|cancel|BUYER/i)
    expect(await availableOf(offerId)).toBe("100")
  })
})

describe("GET /api/me (contract §3)", () => {
  it("buyerPausedUntil: the third's time + 24 h while paused, null at the end and for others", async () => {
    await pause(taker)

    const read = async (who: Person) =>
      (
        (await (await me(request(who), none)).json()) as {
          buyerPausedUntil: string | null
        }
      ).buyerPausedUntil

    expect(await read(taker)).toBe(pauseEnd().toISOString())
    expect(await read(author)).toBeNull()
    vi.setSystemTime(pauseEnd())
    expect(await read(taker)).toBeNull()
  })
})

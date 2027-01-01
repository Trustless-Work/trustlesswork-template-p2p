import { Keypair } from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OrderState } from "@/generated/prisma/enums"
import type { Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"
import { hasSettlementKeys } from "@/server/platform-signer"

import { POST } from "./route"

vi.mock("@/server/platform-signer", () => ({ hasSettlementKeys: vi.fn() }))

/** T014 (SC-006, contract §1): the route, per actor and per code it can answer without the chain. */

interface Person {
  readonly userId: string
  readonly token: string
  readonly address: string
}

const DECLARED = { declaration: { accepted: true, textVersion: "v1" } }

let buyer: Person
let seller: Person
let order: Order

async function person(): Promise<Person> {
  const address = Keypair.random().publicKey()
  const { session, token } = await createSession(address)
  return { userId: session.userId, token, address }
}

async function orderIn(state: OrderState, deadlineIn = 600_000) {
  const deadline = new Date(Date.now() + deadlineIn)
  order = await createOrder({
    buyerId: buyer.userId,
    buyerAddress: buyer.address,
    sellerId: seller.userId,
    sellerAddress: seller.address,
    state,
    depositDeadlineAt: deadline,
    paymentDeadlineAt: state === "CREATED" ? null : deadline,
  })
  await db.offer.update({
    where: { id: order.offerId },
    data: { availableAmount: "50" },
  })
}

function call(
  who: Person | null,
  body: unknown,
  {
    id = order.id,
    query = "",
    headers = {},
  }: {
    id?: string
    query?: string
    headers?: Record<string, string>
  } = {}
) {
  const request = new NextRequest(
    `http://localhost:3000/api/orders/${id}/cancel${query}`,
    {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        ...(who && { cookie: `p2p_session=${who.token}` }),
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }
  )
  return POST(request, { params: Promise.resolve({ id }) })
}

async function answer(response: Response) {
  return { status: response.status, body: (await response.json()) as object }
}

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  vi.mocked(hasSettlementKeys).mockReturnValue(true)
  buyer = await person()
  seller = await person()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("POST /api/orders/[id]/cancel", () => {
  it("200 for the seller in CREATED: cancelled at once, no-store, audited", async () => {
    await orderIn("CREATED")

    const response = await call(seller, {})

    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(await answer(response)).toEqual({
      status: 200,
      body: { state: "CANCELLED", isSettling: false },
    })
    const [entry] = await db.auditLog.findMany({
      where: { entityId: order.id, action: "order.cancel" },
    })
    expect(entry).toMatchObject({
      outcome: "SUCCESS",
      actorId: seller.userId,
      metadata: { state: "CANCELLED", isSettling: false },
    })
  })

  it("202 for the buyer in custody, and the same 202 again", async () => {
    await orderIn("IN_CUSTODY")
    const expected = {
      status: 202,
      body: { state: "IN_CUSTODY", isSettling: true },
    }

    expect(await answer(await call(buyer, DECLARED))).toEqual(expected)
    expect(await answer(await call(buyer, DECLARED))).toEqual(expected)
    expect(
      await db.cancellationDeclaration.count({ where: { orderId: order.id } })
    ).toBe(1)
  })

  it("the declaration is read only from the body: a header or a query never counts (SC-006)", async () => {
    await orderIn("CREATED")

    const response = await call(
      buyer,
      {},
      {
        query: "?declaration=v1&accepted=true",
        headers: { "x-declaration": "v1", "x-declaration-accepted": "true" },
      }
    )

    expect(await answer(response)).toMatchObject({
      status: 409,
      body: { code: "DECLARATION_MISSING", requestId: expect.any(String) },
    })
    expect(
      await db.order.findUniqueOrThrow({ where: { id: order.id } })
    ).toMatchObject({
      state: "CREATED",
      settlementIntent: null,
    })
    const [entry] = await db.auditLog.findMany({
      where: { entityId: order.id, action: "order.cancel" },
    })
    expect(entry).toMatchObject({
      outcome: "REJECTED",
      errorCode: "DECLARATION_MISSING",
    })
  })

  it.each([
    [
      "the seller in custody",
      "IN_CUSTODY",
      "seller",
      {},
      403,
      "ACTOR_NOT_ALLOWED",
    ],
    [
      "the buyer in PAYMENT_MARKED",
      "PAYMENT_MARKED",
      "buyer",
      DECLARED,
      409,
      "TRANSITION_NOT_ALLOWED",
    ],
    [
      "the seller with a declaration",
      "CREATED",
      "seller",
      DECLARED,
      400,
      "VALIDATION_FAILED",
    ],
    [
      "an unknown field",
      "CREATED",
      "buyer",
      { ...DECLARED, force: true },
      400,
      "VALIDATION_FAILED",
    ],
  ] as const)("%s: %i %s", async (_, state, who, body, status, code) => {
    await orderIn(state)

    expect(
      await answer(await call(who === "buyer" ? buyer : seller, body))
    ).toMatchObject({
      status,
      body: { code },
    })
  })

  it("409 DEADLINE_PASSED at the deadline", async () => {
    await orderIn("IN_CUSTODY", -1)

    expect(await answer(await call(buyer, DECLARED))).toMatchObject({
      status: 409,
      body: { code: "DEADLINE_PASSED" },
    })
  })

  it("409 ORDER_ON_HOLD on a held order", async () => {
    await orderIn("CREATED")
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "TEST" },
    })

    expect(await answer(await call(seller, {}))).toMatchObject({
      status: 409,
      body: { code: "ORDER_ON_HOLD" },
    })
  })

  it("503 SETTLEMENT_UNAVAILABLE in custody without the platform keys", async () => {
    await orderIn("IN_CUSTODY")
    vi.mocked(hasSettlementKeys).mockReturnValue(false)

    expect(await answer(await call(buyer, DECLARED))).toMatchObject({
      status: 503,
      body: { code: "SETTLEMENT_UNAVAILABLE" },
    })
  })

  it("404 for a stranger, an unknown id and a malformed id, before the body", async () => {
    await orderIn("CREATED")
    const stranger = await person()

    for (const [who, id] of [
      [stranger, order.id],
      [buyer, "00000000-0000-4000-8000-000000000000"],
      [buyer, "x"],
    ] as const) {
      expect(await answer(await call(who, "{", { id }))).toMatchObject({
        status: 404,
        body: { code: "ORDER_NOT_FOUND" },
      })
    }
  })

  it("401 without a session, 403 from another site", async () => {
    await orderIn("CREATED")

    expect((await call(null, {})).status).toBe(401)
    expect(
      (await call(seller, {}, { headers: { origin: "https://evil.example" } }))
        .status
    ).toBe(403)
  })
})

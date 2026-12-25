import { randomUUID } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ORDER_STATES, type OrderState } from "@/domain/order"
import { paymentReference } from "@/domain/payment-details"
import type { Order } from "@/generated/prisma/client"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import {
  createOrder,
  createTransition,
  createUser,
} from "@/lib/db/testing/records"
import { encrypt } from "@/lib/encryption"

import { getPaymentDetails, REVEAL } from "./payment-details"

// The reveal entry is written a moment after the check for an earlier one, so that parallel views
// overlap there: only the order lock can keep them to one entry.
vi.mock("@/lib/api/audit-log", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/audit-log")>()
  return {
    ...actual,
    writeAuditLog: vi.fn(
      async (...args: Parameters<typeof actual.writeAuditLog>) => {
        await new Promise((resolve) => setTimeout(resolve, 50))
        return actual.writeAuditLog(...args)
      }
    ),
  }
})

const BUYER_STATES: readonly OrderState[] = [
  "IN_CUSTODY",
  "PAYMENT_MARKED",
  "IN_DISPUTE",
]
const DEADLINE = new Date("2030-01-01T10:30:00.000Z")

let iban: string
let holder: string

const sessionOf = (userId: string, isArbiter = false): AuthSession => ({
  id: randomUUID(),
  userId,
  walletAddress: "G".repeat(56),
  displayName: null,
  isArbiter,
})

const options = { requestId: "test-reveal" }

/** An order whose frozen copy holds real, unique details. */
async function orderIn(state: OrderState, plaintext?: string): Promise<Order> {
  const seller = await createUser()
  // Conditions are frozen once written (BR-07): the copy goes in with the order.
  const order = await createOrder({
    state,
    sellerId: seller.id,
    sellerAddress: seller.walletAddress,
    paymentDeadlineAt: DEADLINE,
    paymentDetailsCiphertext: encrypt(
      plaintext ?? JSON.stringify({ holder, iban }),
      { table: "Order", field: "paymentDetailsCiphertext", ownerId: seller.id }
    ),
  })
  // The arbiter only ever reaches an order that is or was disputed.
  await createTransition(order, { sequence: 1, toState: "IN_DISPUTE" })
  return order
}

const reveals = (order: Order) =>
  db.auditLog.findMany({ where: { action: REVEAL, entityId: order.id } })

const outcomeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "returned",
    (error: { status?: number; code?: string }) =>
      `${error.status} ${error.code}`
  )

beforeEach(() => {
  iban = `DE89${Date.now()}${Math.floor(Math.random() * 1e6)}`
  holder = `Holder ${randomUUID()}`
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("getPaymentDetails per actor and state (FR-001, FR-002)", () => {
  it.each(ORDER_STATES)("the buyer in %s", async (state) => {
    const order = await orderIn(state)
    const allowed = BUYER_STATES.includes(state)

    expect(
      await outcomeOf(
        getPaymentDetails(sessionOf(order.buyerId), order.id, options)
      )
    ).toBe(allowed ? "returned" : "409 ORDER_STATE_NOT_ALLOWED")
    expect(await reveals(order)).toHaveLength(allowed ? 1 : 0)
  })

  it.each(ORDER_STATES)("the seller in %s (FR-002, FR-004)", async (state) => {
    const order = await orderIn(state)

    // Nobody before the deposit, the seller included (FR-002, SC-005).
    expect(
      await outcomeOf(
        getPaymentDetails(sessionOf(order.sellerId), order.id, options)
      )
    ).toBe(state === "CREATED" ? "409 ORDER_STATE_NOT_ALLOWED" : "returned")
    // Only the buyer's reveal is audited.
    expect(await reveals(order)).toHaveLength(0)
  })

  it.each(ORDER_STATES)("a stranger in %s", async (state) => {
    const order = await orderIn(state)
    const stranger = await createUser()

    expect(
      await outcomeOf(
        getPaymentDetails(sessionOf(stranger.id), order.id, options)
      )
    ).toBe("404 ORDER_NOT_FOUND")
  })

  it.each(ORDER_STATES)("the arbiter in %s", async (state) => {
    const order = await orderIn(state)
    const arbiter = await createUser()

    expect(
      await outcomeOf(
        getPaymentDetails(sessionOf(arbiter.id, true), order.id, options)
      )
    ).toBe("404 ORDER_NOT_FOUND")
  })

  it("an order that does not exist", async () => {
    const user = await createUser()

    expect(
      await outcomeOf(
        getPaymentDetails(sessionOf(user.id), randomUUID(), options)
      )
    ).toBe("404 ORDER_NOT_FOUND")
  })
})

describe("what it returns (FR-005, contract §1)", () => {
  it("the method, the fields, the amount, the reference and the deadline, nothing else", async () => {
    const order = await orderIn("IN_CUSTODY")

    expect(
      await getPaymentDetails(sessionOf(order.buyerId), order.id, options)
    ).toEqual({
      methodCode: "SEPA",
      methodLabel: "SEPA transfer",
      fields: [
        { label: "Account holder", value: holder },
        { label: "IBAN", value: iban },
      ],
      fiatAmount: "46",
      fiatCurrency: "EUR",
      reference: paymentReference(order.id),
      paymentDeadlineAt: DEADLINE.toISOString(),
    })
  })

  it("OD-B19: a held order can still be read", async () => {
    const order = await orderIn("IN_CUSTODY")
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "INTEGRITY_ALERT" },
    })

    await expect(
      getPaymentDetails(sessionOf(order.buyerId), order.id, options)
    ).resolves.toMatchObject({ reference: paymentReference(order.id) })
  })
})

describe("the reveal audit (FR-003)", () => {
  it("written once, later views add nothing, metadata without details", async () => {
    const order = await orderIn("IN_CUSTODY")
    const buyer = sessionOf(order.buyerId)

    await getPaymentDetails(buyer, order.id, options)
    await getPaymentDetails(buyer, order.id, options)
    await getPaymentDetails(sessionOf(order.sellerId), order.id, options)

    const entries = await reveals(order)
    expect(entries).toEqual([
      expect.objectContaining({
        entityType: "Order",
        actorRole: "BUYER",
        actorId: order.buyerId,
        outcome: "SUCCESS",
        requestId: options.requestId,
        metadata: { orderId: order.id },
      }),
    ])
    expect(JSON.stringify(entries)).not.toContain(iban)
    expect(JSON.stringify(entries)).not.toContain(holder)
  })

  it("two parallel first views write one entry (order lock)", async () => {
    const order = await orderIn("IN_CUSTODY")
    const buyer = sessionOf(order.buyerId)

    await Promise.all(
      Array.from({ length: 5 }, () =>
        getPaymentDetails(buyer, order.id, options)
      )
    )

    expect(await reveals(order)).toHaveLength(1)
  })

  it("the state is read again under the lock: a move after the first read refuses", async () => {
    const order = await orderIn("IN_CUSTODY")
    const findUnique = db.order.findUnique.bind(db.order)
    vi.spyOn(db.order, "findUnique").mockImplementationOnce((async (
      args: unknown
    ) => {
      const found = await findUnique(args as never)
      await db.order.update({
        where: { id: order.id },
        data: { state: "COMPLETED" },
      })
      return found
    }) as never)

    expect(
      await outcomeOf(
        getPaymentDetails(sessionOf(order.buyerId), order.id, options)
      )
    ).toBe("409 ORDER_STATE_NOT_ALLOWED")
    expect(await reveals(order)).toHaveLength(0)
  })

  // A parse error quotes up to 20 characters of its input: the whole secret, here.
  it.each([
    ["not JSON", (secret: string) => secret],
    ["cut JSON", (secret: string) => `{"iban":"${secret}"`],
  ])(
    "a copy that cannot be read (%s): an error without the details, no audit",
    async (_, plaintextOf) => {
      const secret = iban.slice(0, 16)
      const order = await orderIn("IN_CUSTODY", plaintextOf(secret))

      const error = await getPaymentDetails(
        sessionOf(order.buyerId),
        order.id,
        options
      ).catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(Error)
      const { message, stack, cause } = error as Error
      expect(`${message} ${stack} ${String(cause)}`).not.toContain(secret)
      expect(cause).toBeUndefined()
      expect(await reveals(order)).toHaveLength(0)
    }
  )
})

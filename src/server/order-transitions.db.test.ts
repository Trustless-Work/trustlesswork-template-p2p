import { randomUUID } from "node:crypto"

import { describe, expect, it } from "vitest"

import type { OrderActor } from "@/domain/order-state-machine"
import type { Order } from "@/generated/prisma/client"
import type { EscrowAction } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import {
  createEscrowTransaction,
  createOffer,
  createOrder,
  createTransition,
  createUser,
} from "@/lib/db/testing/records"

import { moveOrder, type OrderMove } from "./order-transitions"

const PLATFORM: OrderActor = { role: "platform" }
const PAST = new Date("2020-01-01T00:00:00.000Z")

const buyerOf = ({ buyerId }: Order) =>
  ({ role: "buyer", userId: buyerId }) as const
const sellerOf = ({ sellerId }: Order) =>
  ({ role: "seller", userId: sellerId }) as const

async function proofOf(
  order: Order,
  action: EscrowAction,
  submittedAt = new Date()
) {
  const { id } = await createEscrowTransaction(order, {
    action,
    status: "CONFIRMED",
    submittedAt,
  })
  return id
}

const move = (
  order: Order,
  request: Omit<OrderMove, "orderId" | "requestId">
) => moveOrder({ orderId: order.id, requestId: "test", ...request })

const read = (order: Order) =>
  db.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { transitions: { orderBy: { sequence: "asc" } } },
  })

const declare = ({ id: orderId, buyerId }: Order) =>
  db.cancellationDeclaration.create({
    data: { orderId, buyerId, textVersion: "1" },
  })

const inCustody = (paymentDeadlineAt = new Date(Date.now() + 60_000)) =>
  createOrder({ state: "IN_CUSTODY", version: 1, paymentDeadlineAt })

describe("a complete trade", () => {
  it("writes each state with its history, deadline and transaction", async () => {
    const order = await createOrder({ paymentWindowMinutes: 15 })
    await createTransition(order)
    const start = Date.now()
    const steps = [
      ["DEPOSIT_VERIFIED", sellerOf(order), "FUND"],
      ["PAYMENT_NOTICE", buyerOf(order), "MARK_PAID"],
      ["SELLER_CONFIRMATION", sellerOf(order), "APPROVE_AND_RELEASE"],
    ] as const
    const proofs: string[] = []
    for (const [action, actor, escrowAction] of steps) {
      const escrowTransactionId = await proofOf(order, escrowAction)
      proofs.push(escrowTransactionId)
      await move(order, { action, actor, escrowTransactionId })
    }

    const stored = await read(order)
    expect(stored).toMatchObject({ state: "COMPLETED", version: 3 })
    const minutesLeft = (date: Date | null) =>
      Math.round(((date?.getTime() ?? 0) - start) / 60_000)
    expect(minutesLeft(stored.paymentDeadlineAt)).toBe(15)
    expect(minutesLeft(stored.confirmationDeadlineAt)).toBe(60)
    expect(minutesLeft(stored.closedAt)).toBe(0)
    expect(stored.transitions.slice(1)).toMatchObject([
      {
        sequence: 1,
        fromState: "CREATED",
        toState: "IN_CUSTODY",
        actorRole: "SELLER",
        actorId: order.sellerId,
        reason: "DEPOSIT_VERIFIED",
        escrowTransactionId: proofs[0],
        requestId: "test",
      },
      { sequence: 2, toState: "PAYMENT_MARKED", actorRole: "BUYER" },
      { sequence: 3, toState: "COMPLETED", actorRole: "SELLER" },
    ])
    const { availableAmount } = await db.offer.findUniqueOrThrow({
      where: { id: order.offerId },
    })
    expect(availableAmount.toFixed()).toBe("100")
  })
})

describe("proof on-chain (BR-01, Constitution VII)", () => {
  it.each([
    ["none", async () => undefined],
    ["an unknown one", async () => randomUUID()],
    ["one of another order", async () => proofOf(await createOrder(), "FUND")],
    ["one of another step", (order: Order) => proofOf(order, "DEPLOY")],
    [
      "one without confirmation",
      async (order: Order) =>
        (await createEscrowTransaction(order, { status: "SUBMITTED" })).id,
    ],
  ])("refuses a deposit with %s", async (_name, proof) => {
    const order = await createOrder()

    await expect(
      move(order, {
        action: "DEPOSIT_VERIFIED",
        actor: sellerOf(order),
        escrowTransactionId: await proof(order),
      })
    ).rejects.toThrow("confirmed escrow transaction")
    expect(await read(order)).toMatchObject({ state: "CREATED", version: 0 })
  })

  it("counts what was sent in time and confirmed late, and not the opposite", async () => {
    const deadline = new Date(Date.now() - 60_000)
    const pay = async (submittedAt: Date) => {
      const order = await inCustody(deadline)
      return move(order, {
        action: "PAYMENT_NOTICE",
        actor: buyerOf(order),
        escrowTransactionId: await proofOf(order, "MARK_PAID", submittedAt),
      })
    }

    await expect(pay(new Date(deadline.getTime() - 1))).resolves.toEqual({
      state: "PAYMENT_MARKED",
      isNew: true,
    })
    await expect(pay(deadline)).rejects.toMatchObject({
      status: 409,
      code: "DEADLINE_PASSED",
    })
  })
})

describe("cancellation", () => {
  it("OD-B08: gives the amount back to the offer, by the platform without a person", async () => {
    const offer = await createOffer({ availableAmount: "50" })
    const order = await createOrder({
      offerId: offer.id,
      depositDeadlineAt: PAST,
    })
    await move(order, { action: "DEPOSIT_TIMEOUT", actor: PLATFORM })

    const { transitions, ...stored } = await read(order)
    expect(stored).toMatchObject({ state: "CANCELLED", version: 1 })
    expect(stored.closedAt).toBeInstanceOf(Date)
    expect(transitions).toMatchObject([
      { actorRole: "PLATFORM", actorId: null, reason: "DEPOSIT_TIMEOUT" },
    ])
    const after = await db.offer.findUniqueOrThrow({ where: { id: offer.id } })
    expect(after.availableAmount.toFixed()).toBe("100")
  })

  it("BR-10: the buyer needs the declaration", async () => {
    const order = await createOrder({
      offerId: (await createOffer({ availableAmount: "50" })).id,
    })
    const cancel = () =>
      move(order, { action: "BUYER_CANCELLATION", actor: buyerOf(order) })

    await expect(cancel()).rejects.toMatchObject({
      code: "DECLARATION_MISSING",
    })
    await declare(order)
    await expect(cancel()).resolves.toMatchObject({ state: "CANCELLED" })
  })
})

describe("who and when", () => {
  it("refuses another person, another state and an unknown order", async () => {
    const order = await createOrder()
    const stranger = await createUser()

    await expect(
      move(order, {
        action: "SELLER_CANCELLATION",
        actor: { role: "seller", userId: stranger.id },
      })
    ).rejects.toMatchObject({ status: 403, code: "ACTOR_NOT_ALLOWED" })
    await expect(
      move(order, { action: "PARTY_DISPUTE", actor: buyerOf(order) })
    ).rejects.toMatchObject({ status: 409, code: "TRANSITION_NOT_ALLOWED" })
    await expect(
      moveOrder({
        orderId: randomUUID(),
        requestId: "test",
        action: "DEPOSIT_TIMEOUT",
        actor: PLATFORM,
      })
    ).rejects.toMatchObject({ status: 404 })
    expect(await read(order)).toMatchObject({ version: 0, transitions: [] })
  })
})

describe("at the same time", () => {
  it("one action wins and the other gets a conflict", async () => {
    for (let round = 0; round < 10; round++) {
      const offer = await createOffer({ availableAmount: "50" })
      const order = await createOrder({ offerId: offer.id })
      await declare(order)
      const results = await Promise.allSettled([
        move(order, { action: "SELLER_CANCELLATION", actor: sellerOf(order) }),
        move(order, { action: "BUYER_CANCELLATION", actor: buyerOf(order) }),
      ])

      const lost = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason as unknown] : []
      )
      expect(lost).toEqual([expect.objectContaining({ status: 409 })])
      const { version, transitions } = await read(order)
      expect([version, transitions.length]).toEqual([1, 1])
      const after = await db.offer.findUniqueOrThrow({
        where: { id: offer.id },
      })
      expect(after.availableAmount.toFixed()).toBe("100")
    }
  })

  /** Until another connection waits for a lock. */
  const somebodyWaits = () =>
    expect
      .poll(async () => {
        const [row] = await db.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
        return row?.waiting
      })
      .toBe(1)

  it("does not write over a change that its person did not see", async () => {
    const order = await createOrder()
    // Holds the row, so that the action reads the old version and then waits.
    let action: Promise<unknown> | undefined
    await db.$transaction(async (tx) => {
      await tx.order.update({ where: { id: order.id }, data: { version: 5 } })
      action = move(order, {
        action: "SELLER_CANCELLATION",
        actor: sellerOf(order),
      }).catch((error: unknown) => error)
      await somebodyWaits()
    })

    expect(await action).toMatchObject({ status: 409, code: "ORDER_CHANGED" })
    expect(await read(order)).toMatchObject({ state: "CREATED", version: 5 })
  })

  it("the same escrow transaction moves the order once", async () => {
    for (let round = 0; round < 10; round++) {
      const order = await createOrder()
      const request = {
        action: "DEPOSIT_VERIFIED",
        actor: sellerOf(order),
        escrowTransactionId: await proofOf(order, "FUND"),
      } as const
      const results = await Promise.all(
        [1, 2, 3].map(() => move(order, request))
      )
      results.push(await move(order, request))

      expect(results.filter(({ isNew }) => isNew)).toHaveLength(1)
      expect(new Set(results.map(({ state }) => state))).toEqual(
        new Set(["IN_CUSTODY"])
      )
      const { version, transitions } = await read(order)
      expect([version, transitions.length]).toEqual([1, 1])
    }
  })

  it("accepts a confirmation that another source saved between its two reads", async () => {
    const order = await createOrder()
    const escrowTransactionId = await proofOf(order, "FUND")
    let second: Promise<unknown> | undefined
    await db.$transaction(async (tx) => {
      // It can look for the entry, which is not there yet, but not read the order.
      await tx.$executeRaw`LOCK TABLE "Order" IN ACCESS EXCLUSIVE MODE`
      second = move(order, {
        action: "DEPOSIT_VERIFIED",
        actor: sellerOf(order),
        escrowTransactionId,
      }).catch((error: unknown) => error)
      await somebodyWaits()
      await tx.order.update({
        where: { id: order.id },
        data: { state: "IN_CUSTODY", version: 1 },
      })
      await tx.orderTransition.create({
        data: {
          orderId: order.id,
          sequence: 1,
          fromState: "CREATED",
          toState: "IN_CUSTODY",
          actorRole: "SELLER",
          actorId: order.sellerId,
          reason: "DEPOSIT_VERIFIED",
          escrowTransactionId,
          requestId: "first",
        },
      })
    })

    expect(await second).toEqual({ state: "IN_CUSTODY", isNew: false })
    expect((await read(order)).transitions).toHaveLength(1)
  })

  it("without history there is no change", async () => {
    const offer = await createOffer({ availableAmount: "50" })
    const order = await createOrder({ offerId: offer.id })
    // Takes the position of the entry that the action has to write.
    await createTransition(order, { sequence: 1 })

    await expect(
      move(order, { action: "SELLER_CANCELLATION", actor: sellerOf(order) })
    ).rejects.toThrow("Unique constraint")
    expect(await read(order)).toMatchObject({ state: "CREATED", version: 0 })
    const after = await db.offer.findUniqueOrThrow({ where: { id: offer.id } })
    expect(after.availableAmount.toFixed()).toBe("50")
  })
})

describe("a held order (#59, FR-023)", () => {
  const holdNow = (order: Order) =>
    db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "PLATFORM_KEY_OUTSIDE_APP" },
    })

  it("refuses every move with 409 ORDER_ON_HOLD and changes nothing", async () => {
    const order = await inCustody()
    await holdNow(order)
    const escrowTransactionId = await proofOf(order, "DISPUTE")

    await expect(
      move(order, {
        action: "PARTY_DISPUTE",
        actor: buyerOf(order),
        escrowTransactionId,
      })
    ).rejects.toMatchObject({ status: 409, code: "ORDER_ON_HOLD" })
    await expect(
      move(order, { action: "PAYMENT_TIMEOUT", actor: PLATFORM })
    ).rejects.toMatchObject({ code: "ORDER_ON_HOLD" })
    expect(await read(order)).toMatchObject({
      state: "IN_CUSTODY",
      version: 1,
      transitions: [],
    })
  })

  it("a hold set at the same moment cannot be bypassed: the move waits on the row and refuses", async () => {
    const order = await inCustody()
    const escrowTransactionId = await proofOf(order, "DISPUTE")
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let markLocked = () => {}
    const locked = new Promise<void>((resolve) => (markLocked = resolve))
    const holding = db.$transaction(
      async (tx) => {
        await tx.order.update({
          where: { id: order.id },
          data: { holdAt: new Date(), holdCode: "RACE" },
        })
        markLocked()
        await gate
      },
      { timeout: 10_000 }
    )
    await locked

    // The move reads the order before the hold commits, then waits for its row.
    const moving = move(order, {
      action: "PARTY_DISPUTE",
      actor: buyerOf(order),
      escrowTransactionId,
    })
    const outcome = moving.then(
      () => "moved",
      (error: { code?: string }) => error.code
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    release()
    await holding

    expect(await outcome).toBe("ORDER_ON_HOLD")
    expect(await read(order)).toMatchObject({
      state: "IN_CUSTODY",
      version: 1,
      holdCode: "RACE",
      transitions: [],
    })
  })

  it("a move that committed first stands; the hold comes after it", async () => {
    const order = await inCustody()
    const escrowTransactionId = await proofOf(order, "DISPUTE")
    await move(order, {
      action: "PARTY_DISPUTE",
      actor: buyerOf(order),
      escrowTransactionId,
    })
    await holdNow(order)

    expect(await read(order)).toMatchObject({
      state: "IN_DISPUTE",
      holdCode: "PLATFORM_KEY_OUTSIDE_APP",
    })
    // The same confirmation again is the past, not a new move: still answered.
    await expect(
      move(order, {
        action: "PARTY_DISPUTE",
        actor: buyerOf(order),
        escrowTransactionId,
      })
    ).resolves.toMatchObject({ state: "IN_DISPUTE", isNew: false })
  })
})

import { randomBytes } from "node:crypto"

import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { beforeEach, describe, expect, it } from "vitest"

import type { OrderState } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"
import { parkOpenWork } from "@/lib/db/testing/scheduler"

import { dueLimits } from "./time-limits"

const NOW = new Date()

async function order({
  state = "IN_CUSTODY" as OrderState,
  intent = true,
  held = false,
  withEscrow = true,
} = {}) {
  const created = await createOrder({
    sellerAddress: Keypair.random().publicKey(),
    buyerAddress: Keypair.random().publicKey(),
    state,
    closedAt: state === "CANCELLED" ? new Date() : null,
    ...(intent && {
      settlementIntent: "PAYMENT_TIMEOUT",
      settlementIntentAt: new Date(),
    }),
    ...(held && { holdAt: new Date(), holdCode: "TEST" }),
  })
  if (withEscrow) {
    await db.escrow.create({
      data: {
        orderId: created.id,
        contractId: StrKey.encodeContract(randomBytes(32)),
        network: "testnet",
        deployTxHash: randomBytes(32).toString("hex"),
      },
    })
  }
  return created.id
}

beforeEach(async () => {
  await parkOpenWork()
})

describe("dueLimits: the accepted settlements (#77; #78 adds the deadlines)", () => {
  it("only orders with an intent, not held and not final", async () => {
    const due = await order()
    const created = await order({ state: "CREATED", withEscrow: false })
    await order({ intent: false })
    await order({ held: true })
    await order({ state: "CANCELLED" })

    const result = await dueLimits(NOW, { take: 10, hasKeys: true })

    expect(result).toEqual({
      due: [due, created].sort(),
      needKeys: 0,
    })
  })

  it("without the keys: only those with no escrow, and the others counted", async () => {
    const noEscrow = await order({ state: "CREATED", withEscrow: false })
    await order()
    await order({ state: "CREATED" })
    await order({ held: true })

    expect(await dueLimits(NOW, { take: 10, hasKeys: false })).toEqual({
      due: [noEscrow],
      needKeys: 2,
    })
  })

  it("takes at most `take`, after `after`, wrapping around", async () => {
    const ids = (await Promise.all([order(), order(), order()])).sort()

    expect((await dueLimits(NOW, { take: 2, hasKeys: true })).due).toEqual([
      ids[0],
      ids[1],
    ])
    expect(
      (await dueLimits(NOW, { take: 2, after: ids[1], hasKeys: true })).due
    ).toEqual([ids[2], ids[0]])
    expect(
      (await dueLimits(NOW, { take: 5, after: ids[2], hasKeys: true })).due
    ).toEqual(ids)
    expect((await dueLimits(NOW, { take: 0, hasKeys: true })).due).toEqual([])
  })
})

describe("dueLimits: past the deadline of the state (T031, FR-021)", () => {
  const D = new Date("2027-01-01T12:00:00.000Z")
  const MS = 1

  async function waiting(
    state: OrderState,
    deadline: Date,
    { held = false, withEscrow = true } = {}
  ) {
    const id = await order({ state, intent: false, held, withEscrow })
    await db.order.update({
      where: { id },
      data:
        state === "CREATED"
          ? { depositDeadlineAt: deadline }
          : state === "IN_CUSTODY"
            ? { paymentDeadlineAt: deadline }
            : {
                paymentDeadlineAt: new Date(deadline.getTime() - 3600_000),
                confirmationDeadlineAt: deadline,
              },
    })
    return id
  }

  it("each waiting state is due at its deadline and after it, never before", async () => {
    const states = ["CREATED", "IN_CUSTODY", "PAYMENT_MARKED"] as const
    const ids = new Map<OrderState, string>()
    for (const state of states) ids.set(state, await waiting(state, D))

    const at = async (offset: number) =>
      (
        await dueLimits(new Date(D.getTime() + offset), {
          take: 10,
          hasKeys: true,
        })
      ).due

    expect(await at(-MS)).toEqual([])
    expect(await at(0)).toEqual([...ids.values()].sort())
    expect(await at(MS)).toEqual([...ids.values()].sort())
  })

  it("held, in dispute and final orders are never due, whatever their deadline", async () => {
    await waiting("IN_CUSTODY", D, { held: true })
    for (const state of ["IN_DISPUTE", "COMPLETED", "CANCELLED"] as const) {
      await waiting(state, D)
    }
    expect(
      (
        await dueLimits(new Date(D.getTime() + 3600_000), {
          take: 10,
          hasKeys: true,
        })
      ).due
    ).toEqual([])
  })

  it("without the keys only a CREATED order with no escrow is due; the others with an escrow are counted once", async () => {
    const noEscrow = await waiting("CREATED", D, { withEscrow: false })
    await waiting("CREATED", D)
    await waiting("IN_CUSTODY", D)
    await waiting("PAYMENT_MARKED", D)
    await order()

    expect(await dueLimits(D, { take: 10, hasKeys: false })).toEqual({
      due: [noEscrow],
      needKeys: 4,
    })
  })

  it("an order with an intent past its deadline is listed once", async () => {
    const id = await order({ state: "IN_CUSTODY" })
    await db.order.update({ where: { id }, data: { paymentDeadlineAt: D } })
    expect(await dueLimits(D, { take: 10, hasKeys: true })).toEqual({
      due: [id],
      needKeys: 0,
    })
  })

  it("the rotation goes through every due order before any second turn", async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i += 1) {
      ids.push(await waiting(i % 2 ? "IN_CUSTODY" : "CREATED", D))
    }
    ids.push(await order())
    ids.sort()
    const seen: string[] = []
    let after: string | undefined
    for (let page = 0; page < 3; page += 1) {
      const { due } = await dueLimits(D, { take: 2, after, hasKeys: true })
      seen.push(...due)
      after = due.at(-1)
    }
    expect(seen).toEqual(ids)
  })
})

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

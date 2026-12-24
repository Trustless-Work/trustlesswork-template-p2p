import { describe, expect, it } from "vitest"

import { db } from "@/lib/db"

import {
  createAuditEntry,
  createEscrowTransaction,
  createEvidence,
  createMovement,
  createOffer,
  createOrder,
  createTransition,
} from "./testing/records"

describe("append-only records (BR-16, OD-T21)", () => {
  const RECORDS = [
    ["OrderTransition", async () => createTransition(await createOrder())],
    ["MoneyMovement", async () => createMovement(await createOrder())],
    ["Evidence", async () => createEvidence(await createOrder())],
    ["AuditLog", createAuditEntry],
  ] as const

  describe.each(RECORDS)("%s", (table, create) => {
    it.each([
      [
        "edited",
        `UPDATE "${table}" SET "createdAt" = now() WHERE id = $1::uuid`,
      ],
      ["deleted", `DELETE FROM "${table}" WHERE id = $1::uuid`],
    ])("cannot be %s", async (_name, sql) => {
      const { id } = await create()

      await expect(db.$executeRawUnsafe(sql, id)).rejects.toThrow(
        `${table} is append-only`
      )
    })

    it("cannot be emptied", async () => {
      await expect(
        db.$executeRawUnsafe(`TRUNCATE "${table}" CASCADE`)
      ).rejects.toThrow(`${table} is append-only`)
    })
  })
})

describe("order conditions (BR-07)", () => {
  it.each([
    ["offerId", async () => (await createOffer()).id],
    ["buyerId", async () => (await createOffer()).authorId],
    ["sellerId", async () => (await createOffer()).authorId],
    ["buyerAddress", () => "changed"],
    ["sellerAddress", () => "changed"],
    ["assetCode", () => "EURC"],
    ["assetIssuer", () => "changed"],
    ["assetAmount", () => "51"],
    ["fiatCurrency", () => "USD"],
    ["fiatAmount", () => "47"],
    ["price", () => "0.93"],
    ["paymentMethodCode", () => "OTHER"],
    ["paymentDetailsCiphertext", () => "changed"],
    ["protocolFeePercent", () => "0"],
    ["platformFeePercent", () => "0"],
    ["estimatedNetAmount", () => "48"],
    ["paymentWindowMinutes", () => 31],
  ])("%s cannot change", async (field, newValue) => {
    const { id } = await createOrder()

    await expect(
      db.order.update({ where: { id }, data: { [field]: await newValue() } })
    ).rejects.toThrow("BR-07")
  })

  it("the state, version and deadlines can", async () => {
    const { id } = await createOrder()

    await expect(
      db.order.update({
        where: { id },
        data: {
          state: "IN_CUSTODY",
          version: { increment: 1 },
          paymentDeadlineAt: new Date(),
        },
      })
    ).resolves.toMatchObject({ state: "IN_CUSTODY", version: 1 })
  })
})

describe("offers", () => {
  it.each([
    ["price", { price: "0" }],
    ["minimum", { minAmount: "0" }],
    ["minimum above the maximum", { minAmount: "51" }],
    ["maximum above the total", { maxAmount: "101" }],
  ])("rejects an invalid %s", async (_name, amounts) => {
    await expect(createOffer(amounts)).rejects.toThrow("offer_amounts_valid")
  })

  it.each(["-0.0000001", "100.0000001"])(
    "rejects %s available of 100",
    async (availableAmount) => {
      const { id } = await createOffer()

      await expect(
        db.offer.update({ where: { id }, data: { availableAmount } })
      ).rejects.toThrow("offer_liquidity_valid")
    }
  )

  it("can be used up", async () => {
    await expect(createOffer({ availableAmount: "0" })).resolves.toBeDefined()
  })
})

describe("orders", () => {
  it.each(["assetAmount", "fiatAmount", "price", "estimatedNetAmount"])(
    "rejects a %s of zero",
    async (field) => {
      await expect(createOrder({ [field]: "0" })).rejects.toThrow(
        "order_amounts_valid"
      )
    }
  )

  it("rejects trading with oneself", async () => {
    const { buyerId, buyerAddress } = await createOrder()

    await expect(createOrder({ buyerId, sellerId: buyerId })).rejects.toThrow(
      "order_parties_differ"
    )
    await expect(
      createOrder({ buyerAddress, sellerAddress: buyerAddress })
    ).rejects.toThrow("order_parties_differ")
  })
})

describe("order transitions (BR-16)", () => {
  it.each(["BUYER", "SELLER", "ARBITER"] as const)(
    "rejects one by the %s without the person",
    async (actorRole) => {
      const order = await createOrder()

      await expect(
        createTransition(order, { actorRole, actorId: null })
      ).rejects.toThrow("transition_actor_valid")
    }
  )

  it("accepts one by the platform only without a person", async () => {
    const order = await createOrder()
    const platform = {
      actorRole: "PLATFORM",
      reason: "DEPOSIT_TIMEOUT",
    } as const

    await expect(createTransition(order, platform)).rejects.toThrow(
      "transition_actor_valid"
    )
    await expect(
      createTransition(order, { ...platform, actorId: null })
    ).resolves.toBeDefined()
  })

  it("rejects two with the same position", async () => {
    const order = await createOrder()
    await createTransition(order)

    await expect(createTransition(order)).rejects.toThrow("Unique constraint")
  })
})

describe("escrow transactions", () => {
  it("allows one submitted per order at a time", async () => {
    const order = await createOrder()
    const first = await createEscrowTransaction(order, { status: "SUBMITTED" })
    const second = await createEscrowTransaction(order)
    const submitSecond = () =>
      db.escrowTransaction.update({
        where: { id: second.id },
        data: { status: "SUBMITTED" },
      })

    await expect(submitSecond()).rejects.toThrow("Unique constraint")

    await db.escrowTransaction.update({
      where: { id: first.id },
      data: { status: "CONFIRMED" },
    })
    await expect(submitSecond()).resolves.toBeDefined()
  })
})

describe("money movements", () => {
  it.each(["0", "-1"])("rejects an amount of %s", async (amount) => {
    const order = await createOrder()

    await expect(createMovement(order, { amount })).rejects.toThrow(
      "movement_amount_positive"
    )
  })

  it("keeps one row per escrow when one transaction pays into two orders", async () => {
    const first = await createMovement(await createOrder())
    const { txHash, kind } = first

    const second = await createMovement(await createOrder(), { txHash, kind })

    expect(second.escrowId).not.toBe(first.escrowId)
    expect(await db.moneyMovement.count({ where: { txHash, kind } })).toBe(2)
  })

  it("keeps one row when the same movement is written twice for an escrow", async () => {
    const first = await createMovement(await createOrder())
    const { orderId, escrowId, txHash, kind } = first
    const again = {
      ...first,
      id: undefined,
      createdAt: undefined,
      orderId,
      escrowId,
    }

    const written = await db.moneyMovement.createMany({
      data: [again],
      skipDuplicates: true,
    })

    expect(written.count).toBe(0)
    expect(await db.moneyMovement.count({ where: { txHash, kind } })).toBe(1)
  })
})

describe("evidence", () => {
  const TEXT_ONLY = {
    storageKey: null,
    fileName: null,
    mimeType: null,
    sizeBytes: null,
    sha256: null,
  }

  it.each([
    ["a file without hash", { sha256: null }],
    ["a file without location", { storageKey: null }],
    ["a file without type", { mimeType: null }],
    ["a file without size", { sizeBytes: null }],
    ["an empty file", { sizeBytes: 0 }],
    ["a file with text", { textCiphertext: "v1.a.b.c" }],
    ["a note without text", { ...TEXT_ONLY, kind: "NOTE" }],
    ["a note with a file", { kind: "NOTE", textCiphertext: "v1.a.b.c" }],
  ] as const)("rejects %s", async (_name, overrides) => {
    const order = await createOrder()

    await expect(createEvidence(order, overrides)).rejects.toThrow(
      "evidence_shape_valid"
    )
  })

  it("accepts a note", async () => {
    const note = {
      ...TEXT_ONLY,
      kind: "NOTE",
      textCiphertext: "v1.a.b.c",
    } as const

    await expect(
      createEvidence(await createOrder(), note)
    ).resolves.toBeDefined()
  })

  it("belongs to a dispute exactly when its context says so", async () => {
    const order = await createOrder()
    const { id: disputeId } = await db.dispute.create({
      data: {
        orderId: order.id,
        reason: "PARTY_DISPUTE",
        openedByRole: "BUYER",
        openedById: order.buyerId,
      },
    })

    await expect(createEvidence(order, { context: "DISPUTE" })).rejects.toThrow(
      "evidence_context_valid"
    )
    await expect(createEvidence(order, { disputeId })).rejects.toThrow(
      "evidence_context_valid"
    )
    await expect(
      createEvidence(order, { context: "DISPUTE", disputeId })
    ).resolves.toBeDefined()
  })
})

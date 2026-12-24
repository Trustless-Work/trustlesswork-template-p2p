import { randomBytes } from "node:crypto"

import { StrKey } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Order } from "@/generated/prisma/client"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import type { StellarContractAddress } from "@/types"

import { liftHold, readHold } from "./hold"
import {
  adoptTransaction,
  type AdoptedAction,
  raiseIntegrityAlert,
  verifyPartyDispute,
} from "./integrity"

const readOnChainEscrow = vi.fn()
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => ({ readOnChainEscrow })),
}))

const hash = () => randomBytes(32).toString("hex")
const CLOSED_AT = new Date("2026-12-24T09:28:19.000Z")

let order: Order
let escrowId: string
let contractId: string

const stored = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const auditOf = (action: string) =>
  db.auditLog.findMany({
    where: { entityType: "Order", entityId: order.id, action },
    orderBy: { createdAt: "asc" },
  })
const raise = (
  code: Parameters<typeof raiseIntegrityAlert>[1],
  hold: boolean,
  txHash: string | null = hash(),
  reason?: string
) =>
  raiseIntegrityAlert(
    order.id,
    code,
    {
      txHash,
      eventKind: "tw_release",
      signerRole: "seller",
      contractId,
      reason,
    },
    { hold, requestId: "test-integrity" }
  )
const lift = (reason = "e2e checked the chain") =>
  liftHold(order.id, { reason, requestId: "test-lift" })
const alertLines = () =>
  vi
    .mocked(console.error)
    .mock.calls.map(([line]) => JSON.parse(String(line)))
    .filter(({ event }) => event === "integrity.alert")

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  order = await createOrder({
    state: "IN_CUSTODY",
    version: 1,
    paymentDeadlineAt: new Date(Date.now() + 60_000),
  })
  contractId = StrKey.encodeContract(randomBytes(32))
  const escrow = await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: hash(),
    },
  })
  escrowId = escrow.id
})

afterEach(() => {
  vi.restoreAllMocks()
  readOnChainEscrow.mockReset()
})

describe("raiseIntegrityAlert (T044)", () => {
  it("a holding alert: one audit row and the hold, nothing else of the order", async () => {
    const txHash = hash()
    expect(await raise("OUTSIDE_ACTION_NOT_ALLOWED", true, txHash)).toEqual({
      isNew: true,
      isHeld: true,
    })

    expect(await stored()).toMatchObject({
      state: "IN_CUSTODY",
      version: 1,
      holdCode: "OUTSIDE_ACTION_NOT_ALLOWED",
      holdAt: expect.any(Date),
    })
    expect(await auditOf("INTEGRITY_ALERT")).toMatchObject([
      {
        outcome: "ERROR",
        errorCode: "OUTSIDE_ACTION_NOT_ALLOWED",
        actorRole: "PLATFORM",
        actorId: null,
        requestId: "test-integrity",
        metadata: {
          txHash,
          eventKind: "tw_release",
          signerRole: "seller",
          contractId,
          hold: true,
        },
      },
    ])
    expect(alertLines()).toMatchObject([
      {
        alert: true,
        orderId: order.id,
        alertCode: "OUTSIDE_ACTION_NOT_ALLOWED",
        hold: true,
        txHash,
      },
    ])
  })

  it("an alert-only fact writes the row and no hold", async () => {
    expect(await raise("OUTSIDE_ACTION_NOT_ALLOWED", false)).toEqual({
      isNew: true,
      isHeld: false,
    })
    expect(await stored()).toMatchObject({ holdAt: null, holdCode: null })
    expect(await auditOf("INTEGRITY_ALERT")).toHaveLength(1)
  })

  it("the first holding alert wins", async () => {
    await raise("OUTSIDE_ACTION_NOT_ALLOWED", true)
    const { holdAt } = await stored()
    await raise("ESCROW_CHANGED", true)

    expect(await stored()).toMatchObject({
      holdAt,
      holdCode: "OUTSIDE_ACTION_NOT_ALLOWED",
    })
    expect(await auditOf("INTEGRITY_ALERT")).toHaveLength(2)
  })

  it("the same fact read again, also at the same moment, writes nothing again", async () => {
    const txHash = hash()
    const results = await Promise.all([
      raise("ESCROW_CHANGED", true, txHash),
      raise("ESCROW_CHANGED", true, txHash),
      raise("ESCROW_CHANGED", true, txHash),
    ])
    await raise("ESCROW_CHANGED", true, txHash)

    expect(results.filter(({ isNew }) => isNew)).toHaveLength(1)
    expect(await auditOf("INTEGRITY_ALERT")).toHaveLength(1)
    expect(alertLines()).toHaveLength(1)
  })

  it("another reason on the same transaction is another fact", async () => {
    const txHash = hash()
    await raise("MONEY_MISMATCH", false, txHash, "UNKNOWN_RECIPIENT")
    await raise("MONEY_MISMATCH", false, txHash, "FEES_DIFFER")
    await raise("MONEY_MISMATCH", false, txHash, "FEES_DIFFER")
    expect(await auditOf("INTEGRITY_ALERT")).toHaveLength(2)
  })

  it("after the hold is lifted, the same fact read again does not hold again; a new one does", async () => {
    const txHash = hash()
    await raise("PLATFORM_KEY_OUTSIDE_APP", true, txHash)
    await lift()

    expect(await raise("PLATFORM_KEY_OUTSIDE_APP", true, txHash)).toEqual({
      isNew: false,
      isHeld: false,
    })
    expect(await stored()).toMatchObject({ holdAt: null })

    await raise("PLATFORM_KEY_OUTSIDE_APP", true)
    expect(await stored()).toMatchObject({
      holdCode: "PLATFORM_KEY_OUTSIDE_APP",
    })
  })
})

describe("liftHold (T047a, OD-B20)", () => {
  it("clears the hold with a HOLD_LIFTED row; never sets a state", async () => {
    await raise("OUTSIDE_ACTION_NOT_ALLOWED", true)
    const { holdAt } = await stored()

    expect(await lift("  e2e   checked on the explorer ")).toEqual({
      lifted: true,
      holdCode: "OUTSIDE_ACTION_NOT_ALLOWED",
    })
    expect(await stored()).toMatchObject({
      state: "IN_CUSTODY",
      version: 1,
      holdAt: null,
      holdCode: null,
    })
    expect(await auditOf("HOLD_LIFTED")).toMatchObject([
      {
        outcome: "SUCCESS",
        actorRole: "PLATFORM",
        requestId: "test-lift",
        metadata: {
          reason: "e2e checked on the explorer",
          holdCode: "OUTSIDE_ACTION_NOT_ALLOWED",
          holdAt: holdAt?.toISOString(),
        },
      },
    ])
  })

  it("no hold, or a second lift, changes nothing and writes nothing", async () => {
    expect(await lift()).toEqual({ lifted: false })
    await raise("ESCROW_CHANGED", true)
    await Promise.all([lift(), lift()])
    expect(await lift()).toEqual({ lifted: false })

    expect(await auditOf("HOLD_LIFTED")).toHaveLength(1)
  })

  it("needs a reason, and an order", async () => {
    await raise("ESCROW_CHANGED", true)
    for (const reason of ["", "   ", "a\u0000b", "x".repeat(501)]) {
      await expect(lift(reason)).rejects.toMatchObject({
        code: "INVALID_REASON",
      })
    }
    await expect(
      liftHold("00000000-0000-7000-8000-000000000000", {
        reason: "ok",
        requestId: "t",
      })
    ).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" })
    expect(await stored()).toMatchObject({ holdCode: "ESCROW_CHANGED" })
    expect(await auditOf("HOLD_LIFTED")).toEqual([])
  })

  it("readHold shows the state, the hold and the latest alerts", async () => {
    const txHash = hash()
    await raise("ESCROW_CHANGED", true, txHash)

    expect(await readHold(order.id)).toMatchObject({
      orderId: order.id,
      state: "IN_CUSTODY",
      holdCode: "ESCROW_CHANGED",
      alerts: [{ code: "ESCROW_CHANGED", txHash }],
    })
    expect(await readHold("00000000-0000-7000-8000-000000000000")).toBeNull()
  })
})

describe("adoptTransaction (T042)", () => {
  const adopted = (txHash = hash()): AdoptedAction => ({
    orderId: order.id,
    escrowId,
    contractId,
    action: "DISPUTE",
    signer: { role: "buyer", address: order.buyerAddress },
    txHash,
    ledgerSeq: BigInt(6416180),
    closedAt: CLOSED_AT,
    requestId: "test-adopt",
  })

  it("records the CONFIRMED row of data-model: signer from the chain, sent at ledger close", async () => {
    const row = await adoptTransaction(adopted())

    expect(row).toMatchObject({
      orderId: order.id,
      escrowId,
      contractId,
      action: "DISPUTE",
      status: "CONFIRMED",
      signerRole: "BUYER",
      signerAddress: order.buyerAddress,
      requestedById: null,
      unsignedXdr: null,
      ledgerSeq: BigInt(6416180),
      submittedAt: CLOSED_AT,
      expiresAt: CLOSED_AT,
      confirmedAt: expect.any(Date),
      requestId: "test-adopt",
    })
  })

  it("two adopters at once (webhook and tick) meet on the txHash: one row", async () => {
    const same = adopted()
    const rows = await Promise.all([
      adoptTransaction(same),
      adoptTransaction(same),
      adoptTransaction(same),
    ])

    expect(new Set(rows.map(({ id }) => id)).size).toBe(1)
    expect(
      await db.escrowTransaction.count({ where: { txHash: same.txHash } })
    ).toBe(1)
  })

  it("a hash of another order's transaction is never taken over", async () => {
    const other = await createOrder()
    const theirs = await createEscrowTransaction(other, { action: "FUND" })

    await expect(adoptTransaction(adopted(theirs.txHash))).rejects.toThrow(
      "another order"
    )
  })
})

describe("verifyPartyDispute (T043)", () => {
  const contract = () => contractId as StellarContractAddress

  it("a party's dispute is real when the escrow reads disputed", async () => {
    readOnChainEscrow.mockResolvedValue({
      dispute: { isDisputed: true, resolved: false },
    })
    expect(await verifyPartyDispute(contract(), "buyer")).toBe(true)
    expect(readOnChainEscrow).toHaveBeenCalledWith(contractId)
  })

  it("not disputed yet is false; a signer who is not a party is never read", async () => {
    readOnChainEscrow.mockResolvedValue({
      dispute: { isDisputed: false, resolved: false },
    })
    expect(await verifyPartyDispute(contract(), "seller")).toBe(false)
    readOnChainEscrow.mockClear()
    expect(await verifyPartyDispute(contract(), "platform")).toBe(false)
    expect(readOnChainEscrow).not.toHaveBeenCalled()
  })

  it("a read that fails throws, for the caller to retry", async () => {
    readOnChainEscrow.mockRejectedValue(new Error("down"))
    await expect(verifyPartyDispute(contract(), "buyer")).rejects.toThrow()
  })
})

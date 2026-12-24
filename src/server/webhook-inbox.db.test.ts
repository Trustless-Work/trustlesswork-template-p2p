import { randomBytes, randomUUID } from "node:crypto"

import { StrKey } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Order } from "@/generated/prisma/client"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import {
  type InboxRow,
  KNOWN_EVENT_TYPES,
} from "@/lib/webhooks/envelope.schema"
import { EscrowServiceError } from "@/lib/trustless-work/errors"

import {
  MAX_ATTEMPTS,
  processEvent,
  type ReconcileOrder,
  storeEvent,
} from "./webhook-inbox"

const contractId = () => StrKey.encodeContract(randomBytes(32))
const OPTIONS = { requestId: "test" }

let order: Order
let contract: string
let logged: string[]

function row(overrides: Partial<InboxRow> = {}): InboxRow {
  return {
    id: `evt_${randomUUID()}`,
    type: "escrow.deposited",
    network: "testnet",
    contractId: contract,
    txHash: randomBytes(32).toString("hex"),
    ledgerSeq: BigInt(6416166),
    txIndex: 0,
    eventIndex: 0,
    occurredAt: new Date("2026-12-24T10:00:00.000Z"),
    ignored: null,
    ...overrides,
  }
}

async function withEscrow(reconciledAt: Date | null = null) {
  await db.escrow.create({
    data: {
      orderId: order.id,
      contractId: contract,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
      reconciledAt,
    },
  })
}

async function stored(overrides: Partial<InboxRow> = {}) {
  const event = row(overrides)
  await storeEvent(event)
  return event.id
}

const find = (id: string) =>
  db.webhookEvent.findUniqueOrThrow({ where: { id } })

beforeEach(async () => {
  order = await createOrder()
  contract = contractId()
  logged = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => {
      logged.push(line)
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("storeEvent", () => {
  it("stores the envelope as received, linked to the order of the escrow", async () => {
    await withEscrow()
    const event = row()

    expect(await storeEvent(event)).toEqual({
      result: "created",
      status: "RECEIVED",
    })
    expect(await find(event.id)).toMatchObject({
      orderId: order.id,
      contractId: contract,
      txHash: event.txHash,
      ledgerSeq: BigInt(6416166),
      status: "RECEIVED",
      attempts: 0,
      lastError: null,
    })
  })

  it("finds the order by its deploy before the escrow exists", async () => {
    await createEscrowTransaction(order, {
      action: "DEPLOY",
      contractId: contract,
    })
    const id = await stored({ type: "escrow.initialized" })

    expect(await find(id)).toMatchObject({
      orderId: order.id,
      status: "RECEIVED",
    })
  })

  it("stores the same event twice as one row (TW-WH-6)", async () => {
    await withEscrow()
    const event = row()

    await storeEvent(event)
    expect(await storeEvent(event)).toMatchObject({ result: "duplicate" })
    expect(await db.webhookEvent.count({ where: { id: event.id } })).toBe(1)
  })

  it.each<[string, () => Partial<InboxRow>]>([
    ["of an escrow that is no order's", () => ({ contractId: contractId() })],
    ["without a contract", () => ({ contractId: null })],
    ["of another network", () => ({ network: "mainnet" })],
    ["escrow.funded (TW-WH-9)", () => ({ type: "escrow.funded" })],
    [
      "escrow.milestone_approved",
      () => ({ type: "escrow.milestone_approved" }),
    ],
    ["escrow.ttl_extended", () => ({ type: "escrow.ttl_extended" })],
  ])("stores an event %s as ignored", async (_case, overrides) => {
    await withEscrow()

    const id = await stored(overrides())

    expect(await find(id)).toMatchObject({ status: "IGNORED", lastError: null })
  })

  it.each(["UNKNOWN_TYPE", "UNEXPECTED_SHAPE", "ID_MISMATCH"] as const)(
    "stores a %s event as ignored with its reason",
    async (ignored) => {
      await withEscrow()
      const id = await stored({ ignored })

      expect(await find(id)).toMatchObject({
        status: "IGNORED",
        lastError: ignored,
      })
    }
  )
})

describe("processEvent", () => {
  const COMPLETE = { complete: true }
  const reconcileOk = () => vi.fn<ReconcileOrder>().mockResolvedValue(COMPLETE)

  it("leaves an event ready for the scheduler while nothing can reconcile (before #56)", async () => {
    await withEscrow()
    const id = await stored()

    expect(await processEvent(id, OPTIONS)).toBe("deferred")
    expect(await find(id)).toMatchObject({ status: "RECEIVED", attempts: 0 })
  })

  it("reconciles the order once and marks the event processed", async () => {
    await withEscrow()
    const id = await stored()
    const reconcile = reconcileOk()

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("processed")
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(order.id, OPTIONS)
    const event = await find(id)
    expect(event).toMatchObject({
      status: "PROCESSED",
      attempts: 1,
      lastError: null,
    })
    expect(event.processedAt).toBeInstanceOf(Date)
  })

  it.each(["IGNORED", "PROCESSED"] as const)(
    "skips an event %s",
    async (status) => {
      await withEscrow()
      const id = await stored()
      await db.webhookEvent.update({ where: { id }, data: { status } })
      const reconcile = reconcileOk()

      expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("skipped")
      expect(reconcile).not.toHaveBeenCalled()
    }
  )

  it("skips an id that does not exist", async () => {
    expect(
      await processEvent("evt_missing", {
        ...OPTIONS,
        reconcile: reconcileOk(),
      })
    ).toBe("skipped")
  })

  it("leaves a failed event ready for retry, with a stable code and no upstream text", async () => {
    await withEscrow()
    const id = await stored()
    const reconcile = vi
      .fn<ReconcileOrder>()
      .mockRejectedValueOnce(
        new EscrowServiceError({ kind: "timeout", operation: "readEscrow" })
      )
      .mockResolvedValueOnce(COMPLETE)

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("failed")
    const failed = await find(id)
    expect(failed).toMatchObject({
      status: "FAILED",
      attempts: 1,
      lastError: "TRUSTLESS_WORK_TIMEOUT",
    })

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("processed")
    expect(await find(id)).toMatchObject({
      status: "PROCESSED",
      attempts: 2,
      lastError: null,
    })
  })

  it("records UNEXPECTED for an error without a code, never its message", async () => {
    await withEscrow()
    const id = await stored()
    const reconcile = vi
      .fn<ReconcileOrder>()
      .mockRejectedValue(new Error("password=hunter2 in a message"))

    await processEvent(id, { ...OPTIONS, reconcile })

    expect((await find(id)).lastError).toBe("UNEXPECTED")
    expect(logged.join("\n")).not.toContain("hunter2")
  })

  it("retries an event whose claim was lost in a crash", async () => {
    await withEscrow()
    const id = await stored()
    // A claim that never wrote its outcome: attempts counted, still RECEIVED.
    await db.webhookEvent.update({ where: { id }, data: { attempts: 1 } })
    const reconcile = reconcileOk()

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("processed")
    expect(await find(id)).toMatchObject({ status: "PROCESSED", attempts: 2 })
  })

  it("lets only one of two simultaneous callers process it", async () => {
    await withEscrow()
    const id = await stored()
    const reconcile = vi.fn<ReconcileOrder>(
      () => new Promise((resolve) => setTimeout(() => resolve(COMPLETE), 50))
    )

    const results = await Promise.all([
      processEvent(id, { ...OPTIONS, reconcile }),
      processEvent(id, { ...OPTIONS, reconcile }),
    ])

    expect(results.sort()).toEqual(["processed", "skipped"])
    expect(reconcile).toHaveBeenCalledOnce()
    expect(await find(id)).toMatchObject({ status: "PROCESSED", attempts: 1 })
  })

  describe("every type of escrow-integration §8 (T017)", () => {
    const NO_ACTION = [
      "escrow.funded",
      "escrow.milestone_approved",
      "escrow.ttl_extended",
    ]

    it.each(KNOWN_EVENT_TYPES.filter((type) => !NO_ACTION.includes(type)))(
      "%s → one reconciliation of its order; the type adds nothing else",
      async (type) => {
        await withEscrow()
        const id = await stored({ type })
        const reconcile = reconcileOk()

        expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe(
          "processed"
        )
        expect(reconcile).toHaveBeenCalledExactlyOnceWith(order.id, OPTIONS)
      }
    )

    it.each(NO_ACTION)(
      "%s is stored ignored and never reconciles (TW-WH-9)",
      async (type) => {
        await withEscrow()
        const id = await stored({ type })
        const reconcile = reconcileOk()

        expect(await find(id)).toMatchObject({ status: "IGNORED" })
        expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe(
          "skipped"
        )
        expect(reconcile).not.toHaveBeenCalled()
      }
    )
  })

  it("keeps an event whose reconciliation saw a source not up to date yet (#56)", async () => {
    await withEscrow()
    const id = await stored()
    const reconcile = vi
      .fn<ReconcileOrder>()
      .mockResolvedValueOnce({ complete: false })
      .mockResolvedValueOnce(COMPLETE)

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("failed")
    expect(await find(id)).toMatchObject({
      status: "FAILED",
      attempts: 1,
      lastError: "RECONCILE_PENDING",
      processedAt: null,
    })

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("processed")
    expect(await find(id)).toMatchObject({ status: "PROCESSED", attempts: 2 })
  })

  it("alerts when an event stays not up to date for every attempt", async () => {
    await withEscrow()
    const id = await stored()
    await db.webhookEvent.update({
      where: { id },
      data: { status: "FAILED", attempts: MAX_ATTEMPTS - 1 },
    })
    const reconcile = vi
      .fn<ReconcileOrder>()
      .mockResolvedValue({ complete: false })

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("failed")
    expect(logged.join("\n")).toMatch(
      /"alert":true.*"lastError":"RECONCILE_PENDING".*"event":"webhook.retries_exhausted"/
    )
  })

  it("stops retrying after the last attempt and raises an alert", async () => {
    await withEscrow()
    const id = await stored()
    await db.webhookEvent.update({
      where: { id },
      data: { status: "FAILED", attempts: MAX_ATTEMPTS - 1 },
    })
    const reconcile = vi
      .fn<ReconcileOrder>()
      .mockRejectedValue(new Error("down"))

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("failed")
    expect(logged.join("\n")).toMatch(
      /"alert":true.*"event":"webhook.retries_exhausted"/
    )
    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("skipped")
    expect(reconcile).toHaveBeenCalledOnce()
    expect(await find(id)).toMatchObject({
      status: "FAILED",
      attempts: MAX_ATTEMPTS,
    })
  })

  it("marks an event covered by a reconciliation that started after it arrived", async () => {
    await withEscrow()
    const id = await stored()
    const { receivedAt } = await find(id)
    await db.escrow.update({
      where: { contractId: contract },
      data: { reconciledAt: new Date(receivedAt.getTime() + 1) },
    })
    const reconcile = reconcileOk()

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("covered")
    expect(reconcile).not.toHaveBeenCalled()
    expect(await find(id)).toMatchObject({ status: "PROCESSED", attempts: 0 })
  })

  it("leaves an event for the scheduler when its escrow was reconciled seconds before it arrived", async () => {
    await withEscrow(new Date(Date.now() - 5_000))
    const id = await stored()
    const reconcile = reconcileOk()

    expect(await processEvent(id, { ...OPTIONS, reconcile })).toBe("deferred")
    expect(reconcile).not.toHaveBeenCalled()
    expect(await find(id)).toMatchObject({ status: "RECEIVED", attempts: 0 })
  })

  it("reconciles a burst of deposit events for one order once", async () => {
    await withEscrow()
    const ids = []
    for (let i = 0; i < 20; i++) ids.push(await stored())
    // What #56's reconcileOrder does first: record when it started.
    const reconcile = vi.fn<ReconcileOrder>(async (orderId) => {
      await db.escrow.update({
        where: { orderId },
        data: { reconciledAt: new Date() },
      })
      return COMPLETE
    })

    const results = []
    for (const id of ids)
      results.push(await processEvent(id, { ...OPTIONS, reconcile }))

    expect(reconcile).toHaveBeenCalledOnce()
    expect(results.filter((result) => result === "covered")).toHaveLength(19)
    expect(
      await db.webhookEvent.count({
        where: { id: { in: ids }, status: "PROCESSED" },
      })
    ).toBe(20)
  })
})

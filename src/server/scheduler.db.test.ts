import { randomBytes, randomUUID } from "node:crypto"

import { Asset, Keypair, Networks, StrKey } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type {
  Escrow,
  EscrowTransaction,
  Order,
} from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction } from "@/lib/stellar-network"
import { createTrustlessWorkAdapter } from "@/lib/trustless-work/client"
import type { StellarAccountAddress, StellarContractAddress } from "@/types"

import type { ExcessOutcome } from "./excess"
import {
  type ItemResult,
  LIMITS_CALLS,
  type LimitOutcome,
  newSchedulerMemory,
  runTick,
  type SchedulerMemory,
  type TickOperations,
} from "./scheduler"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readTransactionEffects: vi.fn(),
}))
/** What the app's own code reads, for the tests that run the real server functions. */
const tw = {
  readEscrow: vi.fn(),
  readOnChainEscrow: vi.fn(),
  readOnChainBalance: vi.fn(),
  readEscrowDeposits: vi.fn(),
  readEscrowEvents: vi.fn(),
}
vi.mock("@/lib/trustless-work/client", async (original) => ({
  ...(await original<typeof import("@/lib/trustless-work/client")>()),
  trustlessWork: vi.fn(() => tw),
}))

const AMOUNT = "1.2345678"
const FUND_LEDGER = 6416200
const SECOND = 1000

let sellerAddress: string
let buyerAddress: string
let usdc: string
let contractId: string
let wallets: PlatformAddresses
let order: Order
let escrow: Escrow
let fund: EscrowTransaction
let memory: SchedulerMemory
let lines: string[]

const address = () => Keypair.random().publicKey() as StellarAccountAddress
const hash = () => randomBytes(32).toString("hex")
const contract = () => StrKey.encodeContract(randomBytes(32))

type NetworkSighting = Awaited<ReturnType<typeof findTransaction>>

function sighting(overrides: Record<string, unknown> = {}): NetworkSighting {
  return {
    source: "rpc",
    status: "NOT_FOUND",
    ledger: null,
    closedAt: null,
    latestLedgerCloseTime: new Date(Date.now() - 60_000),
    oldestLedgerCloseTime: new Date(Date.now() - 7 * 24 * 3600_000),
    ...overrides,
  } as NetworkSighting
}
const landed = () =>
  sighting({ status: "SUCCESS", ledger: FUND_LEDGER, closedAt: new Date() })

function onChain() {
  return {
    contractId,
    engagementId: order.id,
    amount: AMOUNT,
    platformFee: 1,
    trustline: { address: usdc },
    roles: {
      approvers: [sellerAddress],
      serviceProviders: [buyerAddress],
      releaseSigners: [sellerAddress],
      disputeResolvers: [wallets.arbiter, wallets.settlementResolver],
      receiver: buyerAddress,
      platform: wallets.platform,
      admin: wallets.admin,
      observers: [],
    },
    milestones: [
      {
        description: "Buyer pays seller off-chain",
        status: "pending",
        approvals: { target: 1, approvalCount: 0, approvedBy: [] },
      },
    ],
    dispute: { isDisputed: false, resolved: false },
    released: false,
  }
}

function detail() {
  return {
    escrow: {
      contractId,
      type: "single-release",
      contractVersion: "v2",
      status: "active",
      anomalies: [],
      amount: AMOUNT,
      balance: AMOUNT,
      asset: { contractId: usdc, decimals: 7 },
      lastLedgerSeq: FUND_LEDGER,
      snapshot: { engagementId: order.id },
    },
    deposits: [],
    depositsHasMore: false,
    depositsTotal: 0,
  }
}

const page = (data: unknown[]) => ({ data, hasMore: false, nextCursor: null })
const deposit = (from: string, amount: string, txHash: string) => ({
  fromAddress: from,
  amount,
  txHash,
  ledgerSeq: FUND_LEDGER,
  ledgerClosedAt: new Date().toISOString(),
  assetInfo: { contractId: usdc },
})
const event = (
  kind: string,
  payload: Record<string, unknown>,
  txHash: string
) => ({
  kind,
  actor: null,
  ledgerSeq: FUND_LEDGER + 2,
  txHash,
  ledgerClosedAt: new Date().toISOString(),
  payload,
})

const stored = (id = order.id) => db.order.findUniqueOrThrow({ where: { id } })
const tick = (options: Partial<Parameters<typeof runTick>[0]> = {}) =>
  runTick({ requestId: `tick-${randomUUID()}`, memory, ...options })

/** An open order with an escrow, nothing else: what the orders step looks at. */
async function openOrder(state: Order["state"] = "IN_CUSTODY") {
  const created = await createOrder({ state })
  await db.escrow.create({
    data: {
      orderId: created.id,
      contractId: contract(),
      network: "testnet",
      deployTxHash: hash(),
    },
  })
  return created.id
}

beforeEach(async () => {
  await parkOpenWork()
  memory = newSchedulerMemory()
  lines = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line) => {
      lines.push(String(line))
    })
  }
  const seller = Keypair.random()
  const buyer = Keypair.random()
  sellerAddress = seller.publicKey()
  buyerAddress = buyer.publicKey()
  const sellerSession = await createSession(sellerAddress)
  const buyerSession = await createSession(buyerAddress)
  const issuer = Keypair.random().publicKey()
  usdc = new Asset("USDC", issuer).contractId(Networks.TESTNET)
  contractId = contract()
  wallets = {
    platform: address(),
    settlementResolver: address(),
    admin: address(),
    arbiter: address(),
  }
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(
    wallets
  )
  order = await createOrder({
    sellerId: sellerSession.session.userId,
    sellerAddress,
    buyerId: buyerSession.session.userId,
    buyerAddress,
    assetIssuer: issuer,
    assetAmount: AMOUNT,
    depositDeadlineAt: new Date(Date.now() + 10 * 60_000),
  })
  escrow = await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: hash(),
    },
  })
  fund = await createEscrowTransaction(order, {
    action: "FUND",
    status: "SUBMITTED",
    escrowId: escrow.id,
    contractId,
    submittedAt: new Date(Date.now() - 60_000),
  })
  vi.mocked(findTransaction).mockResolvedValue(landed())
  tw.readEscrow.mockImplementation(async () => detail())
  tw.readOnChainEscrow.mockImplementation(async () => onChain())
  tw.readOnChainBalance.mockResolvedValue(AMOUNT)
  tw.readEscrowDeposits.mockImplementation(async () =>
    page([deposit(sellerAddress, AMOUNT, fund.txHash)])
  )
  tw.readEscrowEvents.mockImplementation(async () =>
    page([
      event("tw_init", { receiver: buyerAddress }, escrow.deployTxHash),
      event("tw_fund", { funder: sellerAddress }, fund.txHash),
    ])
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(tw)) mock.mockReset()
})

describe("runTick with the real server functions", () => {
  it("T034: a SUBMITTED fund with no webhook and no page open → confirmed and IN_CUSTODY", async () => {
    const summary = await tick()

    expect(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: fund.id } })
    ).toMatchObject({ status: "CONFIRMED" })
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", version: 1 })
    expect(summary).toMatchObject({
      transactions: 1,
      orders: 1,
      rateLimited: false,
    })
    // The orders step then reconciled it completely.
    expect(
      (await db.escrow.findUniqueOrThrow({ where: { id: escrow.id } }))
        .reconciledAt
    ).not.toBeNull()
  })

  it("leaves an expired BUILT the network has not passed: only the network ends it", async () => {
    await db.escrowTransaction.delete({ where: { id: fund.id } })
    const built = await createEscrowTransaction(order, {
      action: "FUND",
      status: "BUILT",
      escrowId: escrow.id,
      contractId,
      expiresAt: new Date(Date.now() - 5 * SECOND),
    })
    // The latest ledger closed before the expiry: the transaction may still land.
    vi.mocked(findTransaction).mockResolvedValue(sighting())

    const summary = await tick()

    expect(summary.transactions).toBe(1)
    expect(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: built.id } })
    ).toMatchObject({ status: "BUILT" })
    expect(await stored()).toMatchObject({ state: "CREATED" })
  })

  it("T035: two ticks at once → one transition, no duplicate money row", async () => {
    await Promise.all([
      tick({ memory: newSchedulerMemory() }),
      tick({ memory: newSchedulerMemory() }),
    ])
    const transitions = await db.orderTransition.findMany({
      where: { orderId: order.id },
    })
    const rows = await db.moneyMovement.findMany({
      where: { orderId: order.id },
    })

    expect(transitions.map(({ toState }) => toState)).toEqual(["IN_CUSTODY"])
    expect(new Set(rows.map((row) => `${row.kind}:${row.txHash}`)).size).toBe(
      rows.length
    )
    // A third run adds nothing.
    await tick()
    expect(
      await db.orderTransition.count({ where: { orderId: order.id } })
    ).toBe(1)
    expect(await db.moneyMovement.count({ where: { orderId: order.id } })).toBe(
      rows.length
    )
  })

  it("does not move a held order (OD-B20): the transaction is recorded, the order stays", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "TEST_HOLD" },
    })

    await tick()

    expect(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: fund.id } })
    ).toMatchObject({ status: "CONFIRMED" })
    expect(await stored()).toMatchObject({ state: "CREATED", version: 0 })
    expect(
      await db.orderTransition.count({ where: { orderId: order.id } })
    ).toBe(0)
  })

  it("records the escrow of a confirmed deploy with no Escrow row, with no page open", async () => {
    await db.escrowTransaction.delete({ where: { id: fund.id } })
    await db.escrow.delete({ where: { id: escrow.id } })
    const deploy = await createEscrowTransaction(order, {
      action: "DEPLOY",
      status: "CONFIRMED",
      contractId,
      submittedAt: new Date(Date.now() - 60_000),
    })
    tw.readOnChainBalance.mockResolvedValue("1")
    tw.readEscrowEvents.mockImplementation(async () =>
      page([event("tw_init", { receiver: buyerAddress }, deploy.txHash)])
    )

    const summary = await tick()

    expect(summary.orders).toBe(1)
    expect(
      await db.escrow.findUnique({ where: { orderId: order.id } })
    ).toMatchObject({ contractId, deployTxHash: deploy.txHash })
  })

  it("T037: logs cron.tick once, with the counts and the results", async () => {
    const summary = await tick()

    const ticks = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter(({ event }) => event === "cron.tick")
    expect(ticks).toHaveLength(1)
    expect(ticks[0]).toMatchObject({
      ...summary,
      confirmed: 2,
      failed: 0,
      notYet: 0,
      alerts: 0,
      errors: 0,
    })
    expect(lines.join("\n")).not.toMatch(/authorization|bearer/i)
  })
})

/**
 * Fakes behind the steps: each reconciliation spends `calls` real requests on the adapter, and each
 * excess return `excessCalls` (when `excess` says one is sent). F-06: `due` is the limits queue
 * (by id, rotated after the cursor like the real one), each visit spends `limitCalls`; the orders in
 * `noEscrow` need no key, every other one does.
 */
function fakes({
  calls = 0,
  answers = () => 200,
  results = () => "confirmed",
  excessCalls = 4,
  excess = () => "sent",
  hasExcessSigner = true,
  onReconcile = async () => {},
  due = [],
  noEscrow = [],
  limitCalls = 5,
  advance = () => "waiting",
  hasSettlementKeys = true,
}: {
  calls?: number | ((orderId: string) => number)
  answers?: (call: number) => number
  results?: (orderId: string) => ItemResult
  excessCalls?: number
  excess?: (orderId: string) => ExcessOutcome
  hasExcessSigner?: boolean
  onReconcile?: (orderId: string) => Promise<void>
  due?: readonly string[]
  noEscrow?: readonly string[]
  limitCalls?: number
  advance?: (orderId: string) => LimitOutcome
  hasSettlementKeys?: boolean
} = {}) {
  let sent = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    sent += 1
    const status = answers(sent)
    return new Response(
      JSON.stringify({ data: [], hasMore: false, nextCursor: null }),
      {
        status,
        headers: {
          "content-type": "application/json",
          ...(status === 429 && { "retry-after": "120" }),
        },
      }
    )
  })
  const adapter = createTrustlessWorkAdapter({
    baseURL: "https://tw.test",
    apiKey: "id.secret",
    fetch,
  })
  const reconciled: string[] = []
  const returned: string[] = []
  const advanced: string[] = []
  /** Every Trustless Work call, in order, by step: what research §7's bound is about. */
  const spent: string[] = []
  const operations: TickOperations = {
    confirm: vi.fn(async () => "notYet" as const),
    process: vi.fn(async () => "confirmed" as const),
    async reconcile(orderId) {
      reconciled.push(orderId)
      const count = typeof calls === "number" ? calls : calls(orderId)
      for (let call = 0; call < count; call += 1) {
        spent.push("reconcile")
        await adapter.readEscrowEvents(contractId as StellarContractAddress)
      }
      await onReconcile(orderId)
      return results(orderId)
    },
    returnExcess: vi.fn(async (orderId: string) => {
      const outcome = excess(orderId)
      if (outcome !== "sent") return outcome
      for (let call = 0; call < excessCalls; call += 1) {
        spent.push("excess")
        await adapter.readEscrowEvents(contractId as StellarContractAddress)
      }
      returned.push(orderId)
      return outcome
    }),
    hasExcessSigner: () => hasExcessSigner,
    dueLimits: vi.fn(async (_now: Date, { take, after, hasKeys }) => {
      const mayStart = (id: string) => hasKeys || noEscrow.includes(id)
      const sorted = [...due].sort().filter(mayStart)
      const next = sorted.filter((id) => after === undefined || id > after)
      return {
        due: [...next, ...sorted.filter((id) => !next.includes(id))].slice(
          0,
          take
        ),
        needKeys: due.filter((id) => !mayStart(id)).length,
      }
    }),
    advanceLimit: vi.fn(async (orderId: string) => {
      advanced.push(orderId)
      for (let call = 0; call < limitCalls; call += 1) {
        spent.push("limits")
        await adapter.readEscrowEvents(contractId as StellarContractAddress)
      }
      return advance(orderId)
    }),
    hasSettlementKeys: () => hasSettlementKeys,
  }
  return { operations, reconciled, returned, advanced, spent, fetch }
}

describe("runTick: which orders, and how many", () => {
  beforeEach(async () => {
    // The fixture order of the outer setup would take a turn: these tests bring their own.
    await parkOpenWork()
  })

  it("visits every open order, including one whose events are all processed", async () => {
    const quiet = await openOrder()
    await db.escrow.update({
      where: { orderId: quiet },
      data: { reconciledAt: new Date() },
    })
    await db.webhookEvent.create({
      data: {
        id: `evt_${randomUUID()}`,
        type: "escrow.deposited",
        network: "testnet",
        orderId: quiet,
        occurredAt: new Date(),
        status: "PROCESSED",
      },
    })
    const other = await openOrder("CREATED")
    const { operations, reconciled } = fakes()

    await tick({ operations })

    expect(reconciled.sort()).toEqual([quiet, other].sort())
  })

  it("never lets orders that never finish keep a healthy one out (bounded turns)", async () => {
    const stuck = await Promise.all(
      Array.from({ length: 30 }, () => openOrder())
    )
    const healthy = await openOrder()
    // Reconciled recently: an order by `reconciledAt`, nulls first, would never reach it.
    await db.escrow.update({
      where: { orderId: healthy },
      data: { reconciledAt: new Date() },
    })
    // 3 calls each and a budget of 30: 9 orders a tick, so 31 orders take 4 ticks.
    const { operations, reconciled } = fakes({
      calls: 3,
      results: (id) => (id === healthy ? "confirmed" : "notYet"),
    })

    const turns: number[] = []
    for (let run = 0; run < 4; run += 1) {
      const summary = await tick({ operations })
      turns.push(summary.orders)
    }

    expect(turns).toEqual([9, 9, 9, 9])
    // The first 31 turns are 31 different orders: everyone's turn before anyone's second.
    expect(new Set(reconciled.slice(0, 31))).toEqual(
      new Set([...stuck, healthy])
    )
  })

  it("40 open and 40 closed orders → the closed share (one) first, then open ones", async () => {
    const open = await Promise.all(
      Array.from({ length: 40 }, () => openOrder())
    )
    const twoHoursAgo = new Date(Date.now() - 2 * 3600_000)
    await Promise.all(
      Array.from({ length: 40 }, async () => {
        const id = await openOrder()
        await db.order.update({
          where: { id },
          data: { state: "COMPLETED", closedAt: new Date() },
        })
        await db.escrow.update({
          where: { orderId: id },
          data: { reconciledAt: twoHoursAgo },
        })
      })
    )
    const { operations, reconciled } = fakes()

    const summary = await tick({ operations })

    expect(summary.orders).toBe(25)
    expect(open).not.toContain(reconciled[0])
    expect(reconciled.slice(1).every((id) => open.includes(id))).toBe(true)
  })

  it("closed orders of the last 7 days: one before the open ones, the rest after, at most hourly", async () => {
    const open = await openOrder()
    const closed = async (closedAt: Date, reconciledAt: Date | null) => {
      const id = await openOrder()
      await db.order.update({
        where: { id },
        data: { state: "CANCELLED", closedAt },
      })
      await db.escrow.update({ where: { orderId: id }, data: { reconciledAt } })
      return id
    }
    const now = Date.now()
    const due = await closed(
      new Date(now - 3600_000),
      new Date(now - 2 * 3600_000)
    )
    const never = await closed(new Date(now - 3600_000), null)
    await closed(new Date(now - 3600_000), new Date(now - 10 * 60_000))
    await closed(new Date(now - 8 * 24 * 3600_000), null)
    const { operations, reconciled } = fakes()

    await tick({ operations })

    expect(reconciled[1]).toBe(open)
    expect([reconciled[0], reconciled[2]].sort()).toEqual([due, never].sort())
    expect(reconciled).toHaveLength(3)
  })

  it("starts no order with fewer than 5 calls left, and counts the real calls", async () => {
    await Promise.all(Array.from({ length: 12 }, () => openOrder()))
    const { operations, fetch } = fakes({ calls: 3 })

    const summary = await tick({ operations })

    expect(summary).toMatchObject({ orders: 9, twCalls: 27 })
    expect(fetch).toHaveBeenCalledTimes(27)
  })

  it("a 429 on the third order stops every key call, this tick and the next ones until Retry-After", async () => {
    await Promise.all(Array.from({ length: 6 }, () => openOrder()))
    const due = await createEscrowTransaction(order, {
      action: "FUND",
      status: "SUBMITTED",
      submittedAt: new Date(Date.now() - 60_000),
    })
    // Calls 1–6 are the first two orders; the 7th, the third order's first, is refused.
    const { operations, fetch, reconciled } = fakes({
      calls: 3,
      answers: (call) => (call === 7 ? 429 : 200),
    })
    const start = Date.now()

    const first = await tick({ operations, now: new Date(start) })
    expect(first).toMatchObject({
      orders: 3,
      twCalls: 7,
      rateLimited: true,
      stoppedEarly: true,
    })
    expect(fetch).toHaveBeenCalledTimes(7)

    await db.authChallenge.create({
      data: {
        walletAddress: address(),
        message: "expired",
        expiresAt: new Date(start - 25 * 3600_000),
      },
    })
    const second = await tick({
      operations,
      now: new Date(start + 60 * SECOND),
    })
    expect(second).toMatchObject({
      events: 0,
      orders: 0,
      twCalls: 0,
      rateLimited: true,
      challengesDeleted: 1,
    })
    expect(fetch).toHaveBeenCalledTimes(7)
    // Steps 1 and 4 need no key: they ran in both ticks.
    expect(operations.confirm).toHaveBeenCalledTimes(2)
    expect(vi.mocked(operations.confirm).mock.calls[0]?.[0]).toBe(due.id)

    const third = await tick({
      operations,
      now: new Date(start + 121 * SECOND),
    })
    expect(third).toMatchObject({ rateLimited: false })
    expect(third.orders).toBeGreaterThan(0)
    expect(reconciled.length).toBeGreaterThan(3)
  })

  it("retries left-over events older than 30 s, and does not reconcile their order twice", async () => {
    const withEvent = await openOrder()
    const at = (ms: number) => new Date(Date.now() - ms)
    const make = (receivedAt: Date, attempts = 0) =>
      db.webhookEvent.create({
        data: {
          id: `evt_${randomUUID()}`,
          type: "escrow.deposited",
          network: "testnet",
          orderId: withEvent,
          occurredAt: receivedAt,
          receivedAt,
          attempts,
          status: attempts > 0 ? "FAILED" : "RECEIVED",
        },
      })
    const old = await make(at(60 * SECOND))
    await make(at(5 * SECOND))
    await make(at(60 * SECOND), 10)
    const { operations, reconciled } = fakes()

    const summary = await tick({ operations })

    expect(summary.events).toBe(1)
    expect(vi.mocked(operations.process).mock.calls.map(([id]) => id)).toEqual([
      old.id,
    ])
    expect(reconciled).not.toContain(withEvent)
  })

  it("an error in one item is counted and the others still run", async () => {
    const [bad, good] = [await openOrder(), await openOrder()]
    const { operations, reconciled } = fakes()
    const reconcile = operations.reconcile
    operations.reconcile = async (orderId, options) => {
      if (orderId === bad) throw new Error("boom")
      return reconcile(orderId, options)
    }

    await tick({ operations })

    expect(reconciled).toEqual([good])
    const logged = lines.map(
      (line) => JSON.parse(line) as Record<string, unknown>
    )
    expect(logged.find(({ event }) => event === "cron.tick")).toMatchObject({
      errors: 1,
      confirmed: 1,
    })
  })
})

describe("runTick: the excess return of closed orders (#71)", () => {
  const HOUR = 3600_000
  const DAY = 24 * HOUR

  beforeEach(async () => {
    await parkOpenWork()
  })

  /** A completed order, closed at `closedAt`, last reconciled at `reconciledAt`. */
  async function completed(closedAt: Date, reconciledAt: Date | null) {
    const id = await openOrder()
    await db.order.update({
      where: { id },
      data: { state: "COMPLETED", closedAt },
    })
    await db.escrow.update({ where: { orderId: id }, data: { reconciledAt } })
    return id
  }

  it("the bound: 12 busy open orders and one completed order with an excess → returned in the first run, within 30 calls", async () => {
    await Promise.all(Array.from({ length: 12 }, () => openOrder()))
    const closed = await completed(new Date(), new Date(Date.now() - 2 * HOUR))
    // 3 calls an order: the open orders alone would spend the whole budget (9 orders, 27 calls).
    const { operations, reconciled, returned } = fakes({ calls: 3 })

    const summary = await tick({ operations })

    expect(reconciled[0]).toBe(closed)
    expect(returned).toEqual([closed])
    expect(summary.twCalls).toBeLessThanOrEqual(30)
    // The open orders keep the rest: 3 + 4 calls for the closed one, then 7 open orders.
    expect(summary).toMatchObject({ orders: 8, twCalls: 28 })
  })

  it("the bound with many closed orders due: one guaranteed visit a run, so N due closed orders are all seen within N runs", async () => {
    await Promise.all(Array.from({ length: 12 }, () => openOrder()))
    const twoHoursAgo = new Date(Date.now() - 2 * HOUR)
    const closed = await Promise.all(
      Array.from({ length: 3 }, () => completed(new Date(), twoHoursAgo))
    )
    const { operations, returned } = fakes({
      calls: 3,
      onReconcile: async (orderId) => {
        await db.escrow.updateMany({
          where: { orderId },
          data: { reconciledAt: new Date() },
        })
      },
    })

    for (let run = 0; run < 3; run += 1) await tick({ operations })

    expect(returned.sort()).toEqual([...closed].sort())
  })

  it("T025: a completed order is looked at most once an hour, and not after 7 days (fake clock)", async () => {
    const start = Date.now() - 8 * DAY
    let now = start
    const closed = await completed(new Date(start), null)
    const { operations } = fakes({
      excess: () => "none",
      onReconcile: async (orderId) => {
        await db.escrow.updateMany({
          where: { orderId },
          data: { reconciledAt: new Date(now) },
        })
      },
    })
    const visits: number[] = []
    for (const offset of [
      0,
      30 * 60_000,
      HOUR - 1,
      HOUR,
      HOUR + 30 * 60_000,
      7 * DAY,
      7 * DAY + 1,
      7 * DAY + 2 * HOUR,
    ]) {
      now = start + offset
      const before = vi.mocked(operations.returnExcess).mock.calls.length
      await tick({ operations, now: new Date(now) })
      if (vi.mocked(operations.returnExcess).mock.calls.length > before) {
        visits.push(offset)
      }
    }

    // `HOUR`: reconciled exactly an hour before is not older than an hour yet.
    expect(visits).toEqual([0, HOUR + 30 * 60_000, 7 * DAY])
    expect(
      vi
        .mocked(operations.returnExcess)
        .mock.calls.every(([orderId]) => orderId === closed)
    ).toBe(true)
  })

  it("counts its calls in the budget: never starts with fewer than 4 left, and says so in the log", async () => {
    await completed(new Date(), null)
    const { operations, returned } = fakes({ calls: 3 })

    const summary = await tick({ operations, twCalls: 6 })

    expect(returned).toEqual([])
    expect(operations.returnExcess).not.toHaveBeenCalled()
    expect(summary.twCalls).toBe(3)
    const logged = lines.map(
      (line) => JSON.parse(line) as Record<string, unknown>
    )
    expect(logged.find(({ event }) => event === "cron.tick")).toMatchObject({
      excessReturned: 0,
      excessDeferred: 1,
    })
  })

  it("runs only after a complete reconciliation, and never for an open order", async () => {
    await openOrder()
    await completed(new Date(), null)
    const { operations } = fakes({ results: () => "notYet" })

    await tick({ operations })

    expect(operations.returnExcess).not.toHaveBeenCalled()
  })

  it("logs cron.tick with the returns sent", async () => {
    await completed(new Date(), null)
    const { operations } = fakes()

    await tick({ operations })

    const logged = lines.map(
      (line) => JSON.parse(line) as Record<string, unknown>
    )
    expect(logged.find(({ event }) => event === "cron.tick")).toMatchObject({
      excessReturned: 1,
    })
  })

  it("without the settlement resolver key: the app runs, no return is tried, and it is logged once per run", async () => {
    await Promise.all(
      Array.from({ length: 3 }, () => completed(new Date(), null))
    )
    const { operations, reconciled } = fakes({ hasExcessSigner: false })

    await tick({ operations })

    expect(reconciled).toHaveLength(3)
    expect(operations.returnExcess).not.toHaveBeenCalled()
    expect(
      lines.filter((line) => line.includes('"cron.excess_off"'))
    ).toHaveLength(1)
  })
})

describe("runTick: the time limits step (F-06 T008, research §7)", () => {
  const HOUR = 3600_000

  beforeEach(async () => {
    await parkOpenWork()
  })

  const ids = (count: number): string[] =>
    Array.from({ length: count }, () => randomUUID()).sort()

  async function completed() {
    const id = await openOrder()
    await db.order.update({
      where: { id },
      data: { state: "COMPLETED", closedAt: new Date() },
    })
    await db.escrow.update({
      where: { orderId: id },
      data: { reconciledAt: new Date(Date.now() - 2 * HOUR) },
    })
    return id
  }

  const logged = () =>
    lines.map((line) => JSON.parse(line) as Record<string, unknown>)

  it("the worst case: 15 for the limits, 3 + 4 for the closed share, 5 for one open order → 27 of 30, in that order", async () => {
    await Promise.all(Array.from({ length: 12 }, () => openOrder()))
    const closed = await completed()
    // A closed order's visit is 3 reads; an open one's the 5 the budget allows (MIN_CALLS_TO_START).
    const { operations, reconciled, returned, advanced, spent, fetch } = fakes({
      calls: (orderId) => (orderId === closed ? 3 : 5),
      due: ids(10),
    })

    const summary = await tick({ operations })

    expect(advanced).toHaveLength(3)
    expect(spent).toEqual([
      ...Array<string>(LIMITS_CALLS).fill("limits"),
      ...Array<string>(3).fill("reconcile"),
      ...Array<string>(4).fill("excess"),
      ...Array<string>(5).fill("reconcile"),
    ])
    expect(reconciled[0]).toBe(closed)
    expect(returned).toEqual([closed])
    expect(summary).toMatchObject({
      twCalls: 27,
      limits: { visited: 3, decided: 0, settled: 0, deferred: 7 },
    })
    expect(fetch).toHaveBeenCalledTimes(27)
  })

  it("the closed share and its return always run next to a full limits step", async () => {
    const closed = await completed()
    const { operations, returned, advanced } = fakes({
      calls: 3,
      due: ids(40),
    })

    const summary = await tick({ operations })

    expect(advanced).toHaveLength(3)
    expect(returned).toEqual([closed])
    expect(summary.twCalls).toBeLessThanOrEqual(30)
  })

  it("visits that spend nothing never stop the others; the step is bounded by the batch", async () => {
    const { operations, advanced } = fakes({ due: ids(40), limitCalls: 0 })

    const summary = await tick({ operations })

    expect(advanced).toHaveLength(25)
    expect(summary.limits).toMatchObject({ visited: 25, deferred: 0 })
    expect(summary.twCalls).toBe(0)
  })

  it("its own rotation: the next run starts after the last order visited", async () => {
    const due = ids(7)
    const { operations, advanced } = fakes({ due })

    await tick({ operations })
    await tick({ operations })
    await tick({ operations })

    expect(advanced).toEqual([...due, ...due.slice(0, 2)])
  })

  it("counts what the visits came to", async () => {
    const due = ids(3)
    const outcomes: LimitOutcome[] = ["decided", "settled", "waiting"]
    const { operations } = fakes({
      due,
      advance: (orderId) => outcomes[due.indexOf(orderId)],
    })

    const summary = await tick({ operations })

    expect(summary.limits).toEqual({
      visited: 3,
      decided: 1,
      settled: 1,
      deferred: 0,
    })
    expect(logged().find(({ event }) => event === "cron.tick")).toMatchObject({
      limits: summary.limits,
    })
  })

  it("an error on one order is counted and the others still run", async () => {
    const due = ids(3)
    const { operations, advanced } = fakes({ due, limitCalls: 1 })
    const advance = operations.advanceLimit
    operations.advanceLimit = async (orderId, options) => {
      if (orderId === due[1]) throw new Error("boom")
      return advance(orderId, options)
    }

    const summary = await tick({ operations })

    expect(advanced).toEqual([due[0], due[2]])
    expect(summary.limits.visited).toBe(3)
    expect(logged().find(({ event }) => event === "cron.tick")).toMatchObject({
      errors: 1,
    })
  })

  it("a 429 stops the limits step and every later key call", async () => {
    const due = ids(3)
    const { operations, advanced, reconciled } = fakes({
      due,
      limitCalls: 1,
      answers: (call) => (call === 1 ? 429 : 200),
    })
    await openOrder()

    const summary = await tick({ operations })

    expect(advanced).toEqual([due[0]])
    expect(reconciled).toEqual([])
    expect(summary).toMatchObject({
      rateLimited: true,
      limits: { visited: 1, deferred: 2 },
    })
  })

  it("without both platform keys: no order with an escrow starts, the rest of the run goes on, logged once per run (FR-029)", async () => {
    const open = await openOrder()
    const { operations, advanced, reconciled } = fakes({
      due: ids(4),
      hasSettlementKeys: false,
    })

    const summary = await tick({ operations })
    const offs = lines.filter((line) => line.includes('"cron.limits_off"'))

    expect(advanced).toEqual([])
    expect(reconciled).toEqual([open])
    expect(summary.limits).toMatchObject({ visited: 0, deferred: 4 })
    expect(offs).toHaveLength(1)
  })

  it("without the keys, a deposit timeout with no escrow still goes on; the others are put off, logged once", async () => {
    const [bare, other, funded] = ids(3)
    const { operations, advanced } = fakes({
      due: [bare, other, funded],
      noEscrow: [bare, other],
      limitCalls: 0,
      hasSettlementKeys: false,
    })

    const summary = await tick({ operations })

    expect(advanced.sort()).toEqual([bare, other].sort())
    expect(summary.limits).toMatchObject({ visited: 2, deferred: 1 })
    expect(operations.dueLimits).toHaveBeenCalledWith(
      expect.any(Date),
      expect.objectContaining({ hasKeys: false })
    )
    expect(
      lines.filter((line) => line.includes('"cron.limits_off"'))
    ).toHaveLength(1)
  })

  it("without the keys and only orders with no escrow due: no cron.limits_off", async () => {
    const due = ids(2)
    const { operations, advanced } = fakes({
      due,
      noEscrow: due,
      limitCalls: 0,
      hasSettlementKeys: false,
    })

    await tick({ operations })

    expect(advanced).toEqual(due)
    expect(lines.some((line) => line.includes("cron.limits_off"))).toBe(false)
  })

  it("with the keys, every due order goes on and dueLimits is told so", async () => {
    const due = ids(2)
    const { operations, advanced } = fakes({ due, limitCalls: 0 })

    await tick({ operations })

    expect(advanced).toEqual(due)
    expect(operations.dueLimits).toHaveBeenCalledWith(
      expect.any(Date),
      expect.objectContaining({ hasKeys: true })
    )
  })

  it("nothing due: no log line, nothing spent", async () => {
    const { operations } = fakes({ hasSettlementKeys: false })

    const summary = await tick({ operations })

    expect(summary.limits).toEqual({
      visited: 0,
      decided: 0,
      settled: 0,
      deferred: 0,
    })
    expect(lines.some((line) => line.includes("cron.limits_off"))).toBe(false)
  })
})

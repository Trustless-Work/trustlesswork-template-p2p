import { randomBytes } from "node:crypto"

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
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction } from "@/lib/stellar-network"
import { EscrowServiceError } from "@/lib/trustless-work/errors"
import type { StellarAccountAddress } from "@/types"

import { confirmEscrowTransaction } from "./escrow-transactions"
import {
  MAX_EVENT_PAGES,
  MAX_TRAIL_PAGES,
  reconcileOrder,
} from "./reconciliation"
import { processEvent, storeEvent } from "./webhook-inbox"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readTransactionEffects: vi.fn(),
}))
const tw = {
  readEscrow: vi.fn(),
  readOnChainEscrow: vi.fn(),
  readOnChainBalance: vi.fn(),
  readEscrowDeposits: vi.fn(),
  readEscrowEvents: vi.fn(),
}
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => tw),
}))

const AMOUNT = "1.2345678"
const FUND_LEDGER = 6416200
const OPTIONS = { requestId: "reconcile-test" }

let sellerAddress: string
let buyerAddress: string
let usdc: string
let contractId: string
let wallets: PlatformAddresses
let order: Order
let escrow: Escrow
let fund: EscrowTransaction
let lines: string[]

const address = () => Keypair.random().publicKey() as StellarAccountAddress
const hash = () => randomBytes(32).toString("hex")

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

const deposit = (
  from: string,
  amount: string,
  { asset = usdc, txHash = hash(), ledgerSeq = FUND_LEDGER } = {}
) => ({
  fromAddress: from,
  amount,
  txHash,
  ledgerSeq,
  ledgerClosedAt: new Date().toISOString(),
  assetInfo: { contractId: asset },
})
const page = (data: unknown[], nextCursor: string | null = null) => ({
  data,
  hasMore: nextCursor !== null,
  nextCursor,
})

/** An event row as T014 recorded them: `actor` null, the signer in `payload`. */
const event = (
  kind: string,
  payload: Record<string, unknown>,
  txHash = hash()
) => ({
  kind,
  actor: null,
  ledgerSeq: FUND_LEDGER + 2,
  txHash,
  ledgerClosedAt: new Date().toISOString(),
  payload,
})
/** What the read-model shows for the order's own deploy and fund. */
const ownEvents = () => [
  event("tw_init", { receiver: buyerAddress }, escrow.deployTxHash),
  event("tw_fund", { funder: sellerAddress }, fund.txHash),
]

const stored = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const reconciledAt = async () =>
  (await db.escrow.findUniqueOrThrow({ where: { id: escrow.id } })).reconciledAt

beforeEach(async () => {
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
  contractId = StrKey.encodeContract(randomBytes(32))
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
    page([deposit(sellerAddress, AMOUNT, { txHash: fund.txHash })])
  )
  tw.readEscrowEvents.mockImplementation(async () => page(ownEvents()))
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(tw)) mock.mockReset()
})

describe("reconcileOrder, steps 1, 2 and 4 before custody", () => {
  it("confirms a submitted fund with no page open and moves the order into custody", async () => {
    const startedAt = new Date()

    expect(
      await reconcileOrder(order.id, { ...OPTIONS, now: startedAt })
    ).toEqual({ complete: true, pending: [] })

    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", version: 1 })
    expect(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: fund.id } })
    ).toMatchObject({ status: "CONFIRMED" })
    expect(await reconciledAt()).toEqual(startedAt)
    // The deposit checks ran once, inside the fund's confirmation.
    expect(tw.readOnChainBalance).toHaveBeenCalledOnce()
  })

  it("keeps watching while the fund is not on the network yet: no reconciledAt", async () => {
    vi.mocked(findTransaction).mockResolvedValue(sighting())

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["TRANSACTION_PENDING"],
    })
    expect(await stored()).toMatchObject({ state: "CREATED" })
    expect(await reconciledAt()).toBeNull()
  })

  it("keeps watching while the read-model has not indexed the escrow", async () => {
    tw.readEscrow.mockRejectedValue(
      new EscrowServiceError({
        kind: "rejected",
        operation: "readEscrow",
        code: "ESCROW_NOT_FOUND",
      })
    )

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["DEPOSIT_PENDING"],
    })
    expect(await reconciledAt()).toBeNull()
  })

  it("finishes well on a short balance read from the chain: the seller must act, no source lags", async () => {
    tw.readOnChainBalance.mockResolvedValue("1")

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(await stored()).toMatchObject({ state: "CREATED" })
    expect(await reconciledAt()).not.toBeNull()
  })

  it("checks the deposit itself when the fund was confirmed before (no second confirmation)", async () => {
    await db.escrowTransaction.update({
      where: { id: fund.id },
      data: {
        status: "CONFIRMED",
        confirmedAt: new Date(),
        ledgerSeq: FUND_LEDGER,
      },
    })

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    expect(findTransaction).not.toHaveBeenCalled()
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
  })

  it("lets an error of a source reach the caller, changing nothing", async () => {
    tw.readEscrowEvents.mockRejectedValue(
      new EscrowServiceError({ kind: "timeout", operation: "readEscrowEvents" })
    )

    await expect(reconcileOrder(order.id, OPTIONS)).rejects.toMatchObject({
      kind: "timeout",
    })
    expect(await reconciledAt()).toBeNull()
  })

  it("never moves reconciledAt backwards", async () => {
    const later = new Date(Date.now() + 60_000)
    await db.escrow.update({
      where: { id: escrow.id },
      data: { reconciledAt: later },
    })

    await reconcileOrder(order.id, OPTIONS)

    expect(await reconciledAt()).toEqual(later)
  })
})

describe("reconcileOrder, step 3: the events read", () => {
  it("reads every page, oldest first", async () => {
    tw.readEscrowEvents
      .mockResolvedValueOnce(page(ownEvents(), "next"))
      .mockResolvedValueOnce(page([]))

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    expect(tw.readEscrowEvents).toHaveBeenNthCalledWith(2, contractId, "next")
  })

  it("past its bound, keeps watching instead of covering what it did not read", async () => {
    tw.readEscrowEvents.mockClear()
    tw.readEscrowEvents.mockImplementation(async (_id, cursor?: string) =>
      page([], String(Number(cursor ?? 0) + 1))
    )

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["EVENTS_TRUNCATED"],
    })
    expect(tw.readEscrowEvents).toHaveBeenCalledTimes(MAX_EVENT_PAGES)
    expect(await reconciledAt()).toBeNull()
  })

  it.each([
    [
      "a dispute by the buyer",
      () => event("tw_dispute", { signer: buyerAddress, reason: "x" }),
    ],
    [
      "a dispute by the seller",
      () => event("tw_dispute", { signer: sellerAddress, reason: "x" }),
    ],
    [
      "a milestone status change by the buyer",
      () =>
        event("tw_ms_change", { serviceProvider: buyerAddress, updates: [] }),
    ],
    [
      "a resolve by the arbiter",
      () => event("tw_disp_resolve", { disputeResolver: wallets.arbiter }),
    ],
    [
      "an update by the admin (ESCROW_CHANGED)",
      () => event("tw_update", { admin: wallets.admin }),
    ],
    [
      "a milestones change by the admin (ESCROW_CHANGED)",
      () => event("tw_ms_manage", { admin: wallets.admin }),
    ],
    [
      "a release by the seller",
      () => event("tw_release", { releaseSigner: sellerAddress }),
    ],
  ])(
    "keeps %s that nobody judges yet (#59) under watch, never accepted in silence",
    async (_, outside) => {
      const action = outside()
      tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), action]))

      expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
        complete: false,
        pending: ["OUTSIDE_ACTION_UNJUDGED"],
      })
      expect(await reconciledAt()).toBeNull()
      expect(lines.join("\n")).toContain(
        `"event":"reconcile.outside_action_unjudged"`
      )
      expect(lines.join("\n")).toContain(action.txHash)
    }
  )

  it.each([
    ["a stranger's deposit", () => event("tw_fund", { funder: address() })],
    [
      "an approval alone",
      () => event("tw_ms_approve", { approver: sellerAddress }),
    ],
    [
      "an action of someone with no role",
      () => event("tw_dispute", { signer: address() }),
    ],
  ])("skips %s, which never alerts", async (_, skipped) => {
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), skipped()]))

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
  })

  it("logs an event whose signer has no role as foreign", async () => {
    tw.readEscrowEvents.mockResolvedValue(
      page([...ownEvents(), event("tw_dispute", { signer: address() })])
    )

    await reconcileOrder(order.id, OPTIONS)

    expect(lines.join("\n")).toContain(`"event":"reconcile.foreign_actor"`)
  })
})

describe("reconcileOrder, step 4 after custody: DEPOSIT rows (#57 T026)", () => {
  beforeEach(async () => {
    await reconcileOrder(order.id, OPTIONS)
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
  })

  const rows = () =>
    db.moneyMovement.findMany({
      where: { orderId: order.id },
      orderBy: { amount: "asc" },
    })

  it("records every sender's deposit of the order's asset, once, and no other token", async () => {
    const stranger = address()
    const later = deposit(stranger, "0.0000001", { ledgerSeq: FUND_LEDGER + 9 })
    tw.readEscrowDeposits.mockResolvedValue(
      page([
        later,
        deposit(stranger, "5", {
          asset: StrKey.encodeContract(randomBytes(32)),
        }),
        deposit(sellerAddress, AMOUNT, { txHash: fund.txHash }),
      ])
    )

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    await reconcileOrder(order.id, OPTIONS)

    expect(await rows()).toMatchObject([
      {
        kind: "DEPOSIT",
        amount: expect.objectContaining({}),
        fromAddress: stranger,
        txHash: later.txHash,
        toAddress: contractId,
      },
      { kind: "DEPOSIT", fromAddress: sellerAddress, txHash: fund.txHash },
    ])
    expect((await rows()).map(({ amount }) => amount.toFixed(7))).toEqual([
      "0.0000001",
      AMOUNT,
    ])
  })

  it("reads the whole trail and, past its bound, leaves the cut ledger out and keeps watching", async () => {
    const cut = FUND_LEDGER + 50
    tw.readEscrowDeposits.mockClear()
    tw.readEscrowDeposits.mockImplementation(async (_id, cursor?: string) => {
      const index = Number(cursor ?? 0)
      const ledgerSeq =
        index === MAX_TRAIL_PAGES - 1 ? cut : FUND_LEDGER + 100 - index
      return page([deposit(address(), "1", { ledgerSeq })], String(index + 1))
    })

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["DEPOSITS_TRUNCATED"],
    })
    expect(tw.readEscrowDeposits).toHaveBeenCalledTimes(MAX_TRAIL_PAGES)
    const ledgers = (await rows()).map(({ ledgerSeq }) => Number(ledgerSeq))
    expect(ledgers).not.toContain(cut)
    expect(ledgers).toHaveLength(MAX_TRAIL_PAGES - 1 + 1)
  })
})

describe("a landed deploy whose escrow is not recorded yet", () => {
  let deploy: EscrowTransaction

  beforeEach(async () => {
    await db.escrowTransaction.delete({ where: { id: fund.id } })
    await db.escrow.delete({ where: { id: escrow.id } })
    deploy = await createEscrowTransaction(order, {
      action: "DEPLOY",
      status: "CONFIRMED",
      contractId,
      submittedAt: new Date(Date.now() - 60_000),
    })
  })

  const escrowRow = () => db.escrow.findUnique({ where: { orderId: order.id } })
  async function deployWebhook() {
    const id = `evt_${randomBytes(6).toString("hex")}`
    await storeEvent({
      id,
      type: "escrow.initialized",
      network: "testnet",
      contractId,
      txHash: deploy.txHash,
      ledgerSeq: BigInt(FUND_LEDGER),
      txIndex: 0,
      eventIndex: 0,
      occurredAt: new Date(),
      ignored: null,
    })
    return id
  }

  it("keeps the event while the on-chain read fails: not complete, no escrow", async () => {
    tw.readOnChainEscrow.mockRejectedValue(
      new EscrowServiceError({
        kind: "timeout",
        operation: "readOnChainEscrow",
      })
    )
    const id = await deployWebhook()

    expect(
      await processEvent(id, { ...OPTIONS, reconcile: reconcileOrder })
    ).toBe("failed")
    expect(
      await db.webhookEvent.findUniqueOrThrow({ where: { id } })
    ).toMatchObject({ status: "FAILED", lastError: "RECONCILE_PENDING" })
    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["ESCROW_NOT_RECORDED"],
    })
    expect(await escrowRow()).toBeNull()
  })

  it("records the escrow on the next run, once the read works, and finishes well", async () => {
    tw.readOnChainEscrow.mockRejectedValueOnce(
      new EscrowServiceError({
        kind: "timeout",
        operation: "readOnChainEscrow",
      })
    )
    tw.readOnChainBalance.mockResolvedValue("1")
    tw.readEscrowEvents.mockImplementation(async () =>
      page([event("tw_init", { receiver: buyerAddress }, deploy.txHash)])
    )
    const id = await deployWebhook()
    expect(
      await processEvent(id, { ...OPTIONS, reconcile: reconcileOrder })
    ).toBe("failed")

    expect(
      await processEvent(id, { ...OPTIONS, reconcile: reconcileOrder })
    ).toBe("processed")
    const recorded = await escrowRow()
    expect(recorded).toMatchObject({ contractId, deployTxHash: deploy.txHash })
    expect(recorded?.reconciledAt).not.toBeNull()
    expect(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: deploy.id } })
    ).toMatchObject({ escrowId: recorded?.id })
  })
})

describe("coalescing never covers an effect a read did not show", () => {
  async function webhook(txHash: string, type = "escrow.disputed") {
    const id = `evt_${randomBytes(6).toString("hex")}`
    await storeEvent({
      id,
      type,
      network: "testnet",
      contractId,
      txHash,
      ledgerSeq: BigInt(FUND_LEDGER + 3),
      txIndex: 0,
      eventIndex: 0,
      occurredAt: new Date(),
      ignored: null,
    })
    return id
  }

  it("keeps watching while the events read does not show a webhook's transaction yet", async () => {
    await reconcileOrder(order.id, OPTIONS)
    const later = hash()
    await webhook(later, "escrow.milestone_status_changed")
    await db.escrow.update({
      where: { id: escrow.id },
      data: { reconciledAt: null },
    })

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["EVENT_NOT_VISIBLE"],
    })
    expect(await reconciledAt()).toBeNull()
  })

  it("a deposit webhook confirms the fund and is seen in the trail read after custody", async () => {
    const id = await webhook(fund.txHash, "escrow.deposited")

    expect(
      await processEvent(id, { ...OPTIONS, reconcile: reconcileOrder })
    ).toBe("processed")
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
  })

  it("a deposit webhook of a CREATED order is decided by the deposit checks, not the trail", async () => {
    tw.readOnChainBalance.mockResolvedValue("1")
    const id = await webhook(hash(), "escrow.deposited")

    expect(
      await processEvent(id, { ...OPTIONS, reconcile: reconcileOrder })
    ).toBe("processed")
    expect(await stored()).toMatchObject({ state: "CREATED" })
  })
})

describe("webhook and page together (T018, T019, T020)", () => {
  it("T018: a webhook and the page confirming the same fund at once → one history entry", async () => {
    await Promise.all([
      reconcileOrder(order.id, OPTIONS),
      confirmEscrowTransaction(fund.id, OPTIONS),
      reconcileOrder(order.id, OPTIONS),
    ])

    expect(
      await db.orderTransition.findMany({ where: { orderId: order.id } })
    ).toMatchObject([{ toState: "IN_CUSTODY", reason: "DEPOSIT_VERIFIED" }])
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", version: 1 })
  })

  async function stateAfter(types: string[], repeat: number) {
    const ids: string[] = []
    for (const type of types) {
      const id = `evt_${randomBytes(6).toString("hex")}`
      await storeEvent({
        id,
        type,
        network: "testnet",
        contractId,
        txHash: type === "escrow.deposited" ? fund.txHash : escrow.deployTxHash,
        ledgerSeq: BigInt(FUND_LEDGER),
        txIndex: 0,
        eventIndex: 0,
        occurredAt: new Date(),
        ignored: null,
      })
      ids.push(id)
    }
    for (let round = 0; round < repeat; round += 1) {
      for (const id of ids) {
        // The coalescing window would leave repeats to the scheduler: run them as it would.
        await db.escrow.update({
          where: { id: escrow.id },
          data: { reconciledAt: null },
        })
        await db.webhookEvent.update({
          where: { id },
          data: { status: "RECEIVED" },
        })
        await processEvent(id, { ...OPTIONS, reconcile: reconcileOrder })
      }
    }
    const final = await stored()
    return {
      state: final.state,
      version: final.version,
      transitions: (
        await db.orderTransition.findMany({ where: { orderId: order.id } })
      ).map(({ toState, reason }) => [toState, reason]),
      money: (
        await db.moneyMovement.findMany({ where: { orderId: order.id } })
      ).map(({ kind, txHash }) => [kind, txHash]),
    }
  }

  it.each([
    [["escrow.initialized", "escrow.deposited"], 1],
    [["escrow.deposited", "escrow.initialized"], 1],
    [["escrow.deposited", "escrow.deposited", "escrow.initialized"], 3],
  ])(
    "T019: events %j, %i round(s) → the same final state and history",
    async (types, repeat) => {
      expect(await stateAfter(types, repeat)).toEqual({
        state: "IN_CUSTODY",
        version: 1,
        transitions: [["IN_CUSTODY", "DEPOSIT_VERIFIED"]],
        money: [["DEPOSIT", fund.txHash]],
      })
    }
  )

  it("T020: no event path writes the frozen order conditions (BR-07)", async () => {
    // The conditions of guarantees.db.test.ts (BR-07).
    const CONDITIONS = [
      "offerId",
      "buyerId",
      "sellerId",
      "buyerAddress",
      "sellerAddress",
      "assetCode",
      "assetIssuer",
      "assetAmount",
      "fiatCurrency",
      "fiatAmount",
      "price",
      "paymentMethodCode",
      "paymentDetailsCiphertext",
      "protocolFeePercent",
      "platformFeePercent",
      "estimatedNetAmount",
      "paymentWindowMinutes",
    ] as const
    const frozen = (row: Order) =>
      CONDITIONS.map((name) => [name, String(row[name])])
    const before = frozen(await stored())
    tw.readEscrowEvents.mockResolvedValue(
      page([
        ...ownEvents(),
        event("tw_dispute", { signer: buyerAddress }),
        event("tw_update", { admin: wallets.admin }),
      ])
    )

    await reconcileOrder(order.id, OPTIONS)
    tw.readEscrowEvents.mockResolvedValue(page(ownEvents()))
    await reconcileOrder(order.id, OPTIONS)
    tw.readEscrowDeposits.mockResolvedValue(page([deposit(address(), "9")]))
    await reconcileOrder(order.id, OPTIONS)

    expect(frozen(await stored())).toEqual(before)
  })
})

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
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import { serverEnv } from "@/lib/env/server"
import {
  findTransaction,
  readTransactionEffects,
  readTransactionSource,
} from "@/lib/stellar-network"
import {
  newCallMeter,
  noteCall,
  withCallMeter,
} from "@/lib/trustless-work/call-meter"
import { trustlessWork } from "@/lib/trustless-work/client"
import { EscrowServiceError } from "@/lib/trustless-work/errors"
import { calculateSettlement } from "@/domain/money"
import type { DecimalAmount, StellarAccountAddress } from "@/types"

import { confirmEscrowTransaction } from "./escrow-transactions"
import { liftHold } from "./hold"
import { raiseIntegrityAlert } from "./integrity"
import {
  MAX_EVENT_PAGES,
  MAX_TRAIL_PAGES,
  reconcileOrder,
} from "./reconciliation"
import { newSchedulerMemory, runTick, TICK_TW_CALLS } from "./scheduler"
import { MAX_ATTEMPTS, processEvent, storeEvent } from "./webhook-inbox"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readTransactionEffects: vi.fn(),
  readTransactionSource: vi.fn(),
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
  // Horizon has not ingested outside transactions unless a test says so.
  vi.mocked(readTransactionEffects).mockRejectedValue(new Error("not ingested"))
  vi.mocked(readTransactionSource).mockRejectedValue(new Error("not ingested"))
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

  it("FR-031: a deposit check cut by a stranger's dust is no retry (the scheduler watches the order)", async () => {
    tw.readEscrowDeposits.mockImplementation(async (_id, cursor?: string) =>
      page(
        [
          deposit(address(), "0.0000001", {
            ledgerSeq: FUND_LEDGER + 100 - Number(cursor ?? 0),
          }),
        ],
        String(Number(cursor ?? 0) + 1)
      )
    )

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(await stored()).toMatchObject({ state: "CREATED" })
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

const alerts = () =>
  db.auditLog.findMany({
    where: { action: "INTEGRITY_ALERT", entityId: order.id },
    orderBy: { createdAt: "asc" },
  })
const moneyOut = () =>
  db.moneyMovement.findMany({
    where: { orderId: order.id, kind: { not: "DEPOSIT" } },
    orderBy: { amount: "asc" },
  })
const disputedOnChain = () =>
  tw.readOnChainEscrow.mockImplementation(async () => ({
    ...onChain(),
    dispute: { isDisputed: true, resolved: false },
  }))

/** The Horizon effects of a release of `gross` with the order's fees (0.3 % + 1 %). */
function releaseEffects(gross: string) {
  const { net, protocolFee, platformFee } = calculateSettlement(
    gross as DecimalAmount,
    { protocolFeePercent: "0.3", platformFeePercent: "1" }
  )
  const credit = (account: string, amount: string, index: number) => ({
    type: "account_credited",
    paging_token: `1-${index}`,
    account,
    amount,
    asset_type: "credit_alphanum4",
    asset_code: "USDC",
    asset_issuer: order.assetIssuer,
    created_at: new Date(),
  })
  return [
    credit(address(), protocolFee, 1),
    credit(wallets.platform, platformFee, 2),
    credit(buyerAddress, net, 3),
  ]
}

/** One transaction: the seller's approval and release together, as T008 recorded it. */
function sellerRelease(txHash = hash()) {
  return [
    event("tw_ms_approve", { approver: sellerAddress }, txHash),
    event(
      "tw_release",
      { releaseSigner: sellerAddress, amount: AMOUNT },
      txHash
    ),
  ]
}

describe("reconcileOrder, step 3: the events read", () => {
  it("reads every page, oldest first", async () => {
    tw.readEscrowEvents
      .mockResolvedValueOnce(page(ownEvents(), "next"))
      .mockResolvedValueOnce(page([]))

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    expect(tw.readEscrowEvents).toHaveBeenNthCalledWith(
      2,
      contractId,
      "next",
      "asc"
    )
  })

  it("never judges the order's own transactions", async () => {
    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(await alerts()).toHaveLength(0)
  })
})

describe("reconcileOrder, step 3: outside actions (#59 T046)", () => {
  it.each([
    ["buyer", () => buyerAddress, "BUYER"],
    ["seller", () => sellerAddress, "SELLER"],
  ] as const)(
    "adopts a direct %s dispute verified on the chain and moves the order to IN_DISPUTE",
    async (_, signer, role) => {
      // In custody first: the escrow reads disputed only after the deposit was checked.
      await reconcileOrder(order.id, OPTIONS)
      disputedOnChain()
      const dispute = event("tw_dispute", { signer: signer(), reason: "x" })
      tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), dispute]))

      expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
        complete: true,
        pending: [],
      })
      // Moved in the same run that adopted it, then a repeat changes nothing.
      expect(await stored()).toMatchObject({ state: "IN_DISPUTE", version: 2 })
      await reconcileOrder(order.id, OPTIONS)

      expect(await stored()).toMatchObject({ state: "IN_DISPUTE", version: 2 })
      const adopted = await db.escrowTransaction.findUniqueOrThrow({
        where: { txHash: dispute.txHash },
      })
      expect(adopted).toMatchObject({
        action: "DISPUTE",
        status: "CONFIRMED",
        signerRole: role,
        signerAddress: signer(),
      })
      expect(
        await db.orderTransition.findMany({
          where: { orderId: order.id, reason: "PARTY_DISPUTE" },
        })
      ).toMatchObject([
        { escrowTransactionId: adopted.id, toState: "IN_DISPUTE" },
      ])
      expect(await alerts()).toHaveLength(0)
    }
  )

  it("adopts a dispute already resolved by the arbiter: the escrow reads resolved, not disputed", async () => {
    await reconcileOrder(order.id, OPTIONS)
    // As testnet reads it after a resolve (PR #59): isDisputed false, resolved true.
    tw.readOnChainEscrow.mockImplementation(async () => ({
      ...onChain(),
      dispute: { isDisputed: false, resolved: true },
    }))
    const dispute = event("tw_dispute", { signer: buyerAddress, reason: "x" })
    const resolve = {
      ...event("tw_disp_resolve", { disputeResolver: wallets.arbiter }),
      ledgerSeq: FUND_LEDGER + 3,
    }
    tw.readEscrowEvents.mockResolvedValue(
      page([...ownEvents(), dispute, resolve])
    )

    const result = await reconcileOrder(order.id, OPTIONS)

    // Its money rows wait for Horizon; the dispute is no longer "not yet".
    expect(result.pending).toEqual(["OUTSIDE_PAYOUT_UNREAD"])
    expect((await stored()).state).toBe("IN_DISPUTE")
    expect(await alerts()).toMatchObject([
      {
        errorCode: "OUTSIDE_ACTION_NOT_ALLOWED",
        metadata: expect.objectContaining({
          txHash: resolve.txHash,
          signerRole: "arbiter",
          hold: true,
        }),
      },
    ])
  })

  it("keeps a dispute the chain does not read yet as 'not yet', never an alert", async () => {
    const dispute = event("tw_dispute", { signer: buyerAddress, reason: "x" })
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), dispute]))

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["OUTSIDE_ACTION_NOT_VERIFIED"],
    })
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", holdAt: null })
    expect(await alerts()).toHaveLength(0)
    expect(
      await db.escrowTransaction.findUnique({
        where: { txHash: dispute.txHash },
      })
    ).toBeNull()
  })

  it("alerts and holds a direct early release in IN_CUSTODY, keeps the state and records its money once", async () => {
    const release = sellerRelease()
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), ...release]))
    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    await reconcileOrder(order.id, OPTIONS)

    expect(await stored()).toMatchObject({
      state: "IN_CUSTODY",
      holdCode: "OUTSIDE_ACTION_NOT_ALLOWED",
    })
    expect((await stored()).holdAt).not.toBeNull()
    const [alert, ...more] = await alerts()
    expect(more).toHaveLength(0)
    expect(alert).toMatchObject({
      errorCode: "OUTSIDE_ACTION_NOT_ALLOWED",
      metadata: expect.objectContaining({
        hold: true,
        txHash: release[0].txHash,
        eventKind: "tw_ms_approve+tw_release",
        signerRole: "seller",
      }),
    })
    const settlement = calculateSettlement(AMOUNT as DecimalAmount, {
      protocolFeePercent: "0.3",
      platformFeePercent: "1",
    })
    expect(
      (await moneyOut()).map(({ kind, amount, txHash }) => [
        kind,
        amount.toFixed(7),
        txHash,
      ])
    ).toEqual(
      expect.arrayContaining([
        ["PAYOUT_TO_BUYER", settlement.net, release[0].txHash],
        ["PROTOCOL_FEE", settlement.protocolFee, release[0].txHash],
        ["PLATFORM_FEE", settlement.platformFee, release[0].txHash],
      ])
    )
    expect(await moneyOut()).toHaveLength(3)
    // The effects are read once: the second run finds the rows.
    expect(readTransactionEffects).toHaveBeenCalledTimes(1)
  })

  it("alerts and holds the release at once, and records its money when Horizon shows it", async () => {
    const release = sellerRelease()
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), ...release]))

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["OUTSIDE_PAYOUT_UNREAD"],
    })
    expect((await stored()).holdAt).not.toBeNull()
    expect(await moneyOut()).toHaveLength(0)

    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))
    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    expect(await moneyOut()).toHaveLength(3)
    expect(await alerts()).toHaveLength(1)
  })

  it.each([
    [
      "a milestone status change by the buyer (unverified, no hold)",
      () => [event("tw_ms_change", { serviceProvider: buyerAddress })],
      "OUTSIDE_ACTION_UNVERIFIED",
      false,
    ],
    [
      "an update by the admin (our key)",
      () => [event("tw_update", { admin: wallets.admin })],
      "ESCROW_CHANGED",
      true,
    ],
    [
      "a withdraw by the settlement resolver (our key)",
      () => [
        event("tw_withdraw", { disputeResolver: wallets.settlementResolver }),
      ],
      "PLATFORM_KEY_OUTSIDE_APP",
      true,
    ],
  ])("alerts %s", async (_, outside, code, hold) => {
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), ...outside()]))

    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toMatchObject([
      { errorCode: code, metadata: expect.objectContaining({ hold }) },
    ])
    expect((await stored()).holdAt !== null).toBe(hold)
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
  })

  it.each([
    ["a stranger's deposit", () => event("tw_fund", { funder: address() })],
    [
      "an approval alone",
      () => event("tw_ms_approve", { approver: sellerAddress }),
    ],
    [
      "a dispute signed by someone with no role",
      () => event("tw_dispute", { signer: address() }),
    ],
  ])("skips %s: no alert, no hold, nothing to wait for", async (_, skipped) => {
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), skipped()]))

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(await alerts()).toHaveLength(0)
    expect((await stored()).holdAt).toBeNull()
  })

  it("logs an action whose signer has no role as foreign", async () => {
    tw.readEscrowEvents.mockResolvedValue(
      page([...ownEvents(), event("tw_dispute", { signer: address() })])
    )

    await reconcileOrder(order.id, OPTIONS)

    expect(lines.join("\n")).toContain(`"event":"reconcile.foreign_actor"`)
  })

  it("reads the signer of an event with none in its payload from the chain: a stranger is skipped", async () => {
    const odd = event("tw_ttl_bump", {})
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), odd]))
    vi.mocked(readTransactionSource).mockResolvedValue(address())

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    expect(readTransactionSource).toHaveBeenCalledWith(odd.txHash)
    expect(await alerts()).toHaveLength(0)
  })

  it("alerts, without a hold, a kind it does not know signed by a party", async () => {
    const odd = event("tw_ttl_bump", {})
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), odd]))
    vi.mocked(readTransactionSource).mockResolvedValue(buyerAddress)

    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toMatchObject([
      {
        errorCode: "OUTSIDE_ACTION_UNVERIFIED",
        metadata: expect.objectContaining({
          hold: false,
          reason: "UNKNOWN_KIND",
        }),
      },
    ])
    expect((await stored()).holdAt).toBeNull()
  })

  it("waits, with no alert, while Horizon has not shown who signed it", async () => {
    tw.readEscrowEvents.mockResolvedValue(
      page([...ownEvents(), event("tw_ttl_bump", {})])
    )

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: false,
      pending: ["SIGNER_UNREAD"],
    })
    expect(await alerts()).toHaveLength(0)
  })
})

describe("FR-031: a flood of a stranger's dust deposits", () => {
  const dust = () =>
    event("tw_fund", { funder: address(), amount: "0.0000001" })

  /** Oldest first: the order's own events, then dust past the bound. Newest first: `newest`. */
  function flooded(newest: () => unknown[]) {
    tw.readEscrowEvents.mockImplementation(
      async (_id, cursor?: string, order?: string) => {
        const index = Number(cursor ?? 0)
        if (order === "desc") return page(newest(), `d${index + 1}`)
        return page(index === 0 ? ownEvents() : [dust()], String(index + 1))
      }
    )
  }

  it("still detects a later early release: alert, hold, money, and the run finishes", async () => {
    const release = sellerRelease()
    let first = true
    flooded(() => {
      const events = first ? [...release, dust()] : [dust()]
      first = false
      return events
    })
    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(tw.readEscrowEvents).toHaveBeenCalledTimes(2 * MAX_EVENT_PAGES)
    expect(await alerts()).toMatchObject([
      {
        errorCode: "OUTSIDE_ACTION_NOT_ALLOWED",
        metadata: expect.objectContaining({ txHash: release[0].txHash }),
      },
    ])
    expect((await stored()).holdAt).not.toBeNull()
    expect(await moneyOut()).toHaveLength(3)
  })

  it("detects a release buried in the middle from the escrow's own state", async () => {
    flooded(() => [dust()])
    tw.readOnChainEscrow.mockImplementation(async () => ({
      ...onChain(),
      released: true,
    }))

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    expect(await alerts()).toMatchObject([
      {
        errorCode: "OUTSIDE_ACTION_NOT_ALLOWED",
        metadata: expect.objectContaining({
          txHash: null,
          reason: "RELEASED_UNREAD",
          signerRole: "seller",
          hold: true,
        }),
      },
    ])
    expect((await stored()).holdAt).not.toBeNull()
  })

  it("does not alert a release that is our own, still on its way", async () => {
    flooded(() => [dust()])
    await reconcileOrder(order.id, OPTIONS) // the fund: in custody, one transaction in flight at a time
    tw.readOnChainEscrow.mockImplementation(async () => ({
      ...onChain(),
      released: true,
    }))
    // Landed, but Horizon has not shown its effects yet: it stays SUBMITTED.
    await createEscrowTransaction(order, {
      action: "APPROVE_AND_RELEASE",
      status: "SUBMITTED",
      escrowId: escrow.id,
      contractId,
      submittedAt: new Date(),
    })

    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toHaveLength(0)
  })

  it("alone causes no alert, no hold and no retry: its webhooks are processed", async () => {
    flooded(() => [dust()])
    const id = `evt_${randomBytes(6).toString("hex")}`
    await storeEvent({
      id,
      type: "escrow.deposited",
      network: "testnet",
      contractId,
      txHash: hash(),
      ledgerSeq: BigInt(FUND_LEDGER + 5),
      txIndex: 0,
      eventIndex: 0,
      occurredAt: new Date(),
      ignored: null,
    })

    expect(
      await processEvent(id, { ...OPTIONS, reconcile: reconcileOrder })
    ).toBe("processed")
    expect(await alerts()).toHaveLength(0)
    expect((await stored()).holdAt).toBeNull()
    expect(lines.join("\n")).toContain(`"event":"reconcile.events_truncated"`)
  })

  /** Every read past the first page: the trail of a flooded escrow (200 dust deposits a page). */
  const floodedTrail = () =>
    tw.readEscrowDeposits.mockImplementation(async (_id, cursor?: string) =>
      page([deposit(address(), "0.0000001")], String(Number(cursor ?? 0) + 1))
    )

  /** The adapter's reads, each counted on the run's meter as the real adapter counts its request. */
  function metered() {
    const counted = Object.fromEntries(
      Object.entries(tw).map(([name, read]) => [
        name,
        (...args: unknown[]) => {
          noteCall()
          return read(...args)
        },
      ])
    )
    vi.mocked(trustlessWork).mockImplementation(() => counted as never)
  }
  afterEach(() => {
    vi.mocked(trustlessWork).mockImplementation(() => tw as never)
  })

  it("spends at most one tick's calls past custody, in the worst case", async () => {
    await reconcileOrder(order.id, OPTIONS) // in custody
    const dispute = event("tw_dispute", { signer: buyerAddress, reason: "x" })
    flooded(() => [dispute, dust()]) // a party dispute to verify in the newest window
    floodedTrail()
    disputedOnChain()
    metered()
    const meter = newCallMeter()

    await withCallMeter(meter, () => reconcileOrder(order.id, OPTIONS))

    // 3 + 3 event pages, 1 dispute verified, 1 escrow flags, 20 trail pages.
    expect(meter.calls).toBe(2 * MAX_EVENT_PAGES + 2 + MAX_TRAIL_PAGES)
    expect(meter.calls).toBeLessThanOrEqual(TICK_TW_CALLS)
  })

  it("spends at most one tick's calls in CREATED, the deposit check's bound unchanged", async () => {
    flooded(() => [dust()])
    floodedTrail()
    metered()
    const meter = newCallMeter()

    await withCallMeter(meter, () => reconcileOrder(order.id, OPTIONS))

    expect(await stored()).toMatchObject({ state: "CREATED" })
    expect(meter.calls).toBeLessThanOrEqual(TICK_TW_CALLS)
  })

  it.each([0, 0.999])(
    "lets a healthy order be reconciled within two ticks of a flooded one (rotation start %s)",
    async (start) => {
      await parkOpenWork()
      const inCustody = async (contract: string) => {
        const created = await createOrder({
          sellerId: order.sellerId,
          sellerAddress,
          buyerId: order.buyerId,
          buyerAddress,
          assetIssuer: order.assetIssuer,
          assetAmount: AMOUNT,
          depositDeadlineAt: new Date(Date.now() + 10 * 60_000),
        })
        await db.order.update({
          where: { id: created.id },
          data: { state: "IN_CUSTODY" },
        })
        return db.escrow.create({
          data: {
            orderId: created.id,
            contractId: contract,
            network: "testnet",
            deployTxHash: hash(),
          },
        })
      }
      const floodedEscrow = await inCustody(
        StrKey.encodeContract(randomBytes(32))
      )
      const healthy = await inCustody(StrKey.encodeContract(randomBytes(32)))
      const isFlood = (id: string) => id === floodedEscrow.contractId
      tw.readEscrowEvents.mockImplementation(
        async (id: string, cursor?: string) =>
          isFlood(id)
            ? page([dust()], String(Number(cursor ?? 0) + 1))
            : page([])
      )
      tw.readEscrowDeposits.mockImplementation(
        async (id: string, cursor?: string) =>
          isFlood(id)
            ? page(
                [deposit(address(), "0.0000001")],
                String(Number(cursor ?? 0) + 1)
              )
            : page([])
      )
      metered()
      const memory = newSchedulerMemory()
      const reconciled = async () =>
        (await db.escrow.findUniqueOrThrow({ where: { id: healthy.id } }))
          .reconciledAt

      const calls: number[] = []
      for (let tick = 0; tick < 2 && !(await reconciled()); tick += 1) {
        calls.push(
          (
            await runTick({
              requestId: `tick-${tick}`,
              memory,
              random: () => start,
            })
          ).twCalls
        )
      }

      expect(await reconciled()).not.toBeNull()
      for (const spent of calls)
        expect(spent).toBeLessThanOrEqual(TICK_TW_CALLS)
    }
  )

  it("does not alert or hold again a release alerted with its hash, then buried by a flood", async () => {
    await reconcileOrder(order.id, OPTIONS)
    tw.readEscrowEvents.mockResolvedValue(
      page([...ownEvents(), ...sellerRelease()])
    )
    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))
    await reconcileOrder(order.id, OPTIONS)
    expect(await alerts()).toHaveLength(1)
    await liftHold(order.id, { reason: "checked", requestId: "op" })
    flooded(() => [dust()])
    tw.readOnChainEscrow.mockImplementation(async () => ({
      ...onChain(),
      released: true,
    }))

    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toHaveLength(1)
    expect((await stored()).holdAt).toBeNull()
  })

  it("does not hold again a release alerted from the state once its hash is read", async () => {
    await reconcileOrder(order.id, OPTIONS)
    flooded(() => [dust()])
    tw.readOnChainEscrow.mockImplementation(async () => ({
      ...onChain(),
      released: true,
    }))
    await reconcileOrder(order.id, OPTIONS)
    expect(await alerts()).toMatchObject([
      { metadata: expect.objectContaining({ reason: "RELEASED_UNREAD" }) },
    ])
    await liftHold(order.id, { reason: "checked", requestId: "op" })
    tw.readEscrowEvents.mockResolvedValue(
      page([...ownEvents(), ...sellerRelease()])
    )
    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)

    expect(await alerts()).toHaveLength(1)
    expect((await stored()).holdAt).toBeNull()
    expect(await moneyOut()).toHaveLength(3) // its money rows, from the hash
  })

  it("alerts, without a hold, a dispute buried by a flood: no signer, nothing adopted", async () => {
    await reconcileOrder(order.id, OPTIONS)
    flooded(() => [dust()])
    disputedOnChain()

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toMatchObject([
      {
        errorCode: "OUTSIDE_ACTION_UNVERIFIED",
        metadata: expect.objectContaining({
          txHash: null,
          reason: "DISPUTED_UNREAD",
          hold: false,
        }),
      },
    ])
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", holdAt: null })
    expect(
      await db.escrowTransaction.count({
        where: { orderId: order.id, action: "DISPUTE" },
      })
    ).toBe(0)
  })

  it("does not alert a disputed escrow whose dispute the order adopted before", async () => {
    await reconcileOrder(order.id, OPTIONS)
    disputedOnChain()
    tw.readEscrowEvents.mockResolvedValue(
      page([
        ...ownEvents(),
        event("tw_dispute", { signer: buyerAddress, reason: "x" }),
      ])
    )
    await reconcileOrder(order.id, OPTIONS)
    expect(await stored()).toMatchObject({ state: "IN_DISPUTE" })
    flooded(() => [dust()])

    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toHaveLength(0)
  })
})

describe("a hold lifted: the pending effect is applied with no page open (#59 T046)", () => {
  const lift = () =>
    liftHold(order.id, { reason: "checked on the chain", requestId: "op" })
  const hold = () =>
    raiseIntegrityAlert(
      order.id,
      "PLATFORM_KEY_OUTSIDE_APP",
      { txHash: hash() },
      { hold: true, requestId: "test" }
    )

  it("moves a fund confirmed during the hold into custody with the fund's own time", async () => {
    await hold()
    // The deadline passes during the hold; the fund was sent before it.
    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: new Date(Date.now() - 1000) },
    })
    await db.escrowTransaction.update({
      where: { id: fund.id },
      data: { submittedAt: new Date(Date.now() - 120_000) },
    })

    await reconcileOrder(order.id, OPTIONS)
    expect(await stored()).toMatchObject({ state: "CREATED" })
    expect(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: fund.id } })
    ).toMatchObject({ status: "CONFIRMED" })

    await lift()
    await reconcileOrder(order.id, OPTIONS)

    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", holdAt: null })
    expect(
      await db.orderTransition.findMany({
        where: { orderId: order.id, reason: "DEPOSIT_VERIFIED" },
      })
    ).toMatchObject([{ escrowTransactionId: fund.id }])
  })

  it("moves a dispute adopted during the hold once lifted, though its webhook was processed", async () => {
    await reconcileOrder(order.id, OPTIONS)
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
    await hold()
    disputedOnChain()
    const dispute = event("tw_dispute", { signer: buyerAddress, reason: "x" })
    tw.readEscrowEvents.mockResolvedValue(page([...ownEvents(), dispute]))
    const id = `evt_${randomBytes(6).toString("hex")}`
    await storeEvent({
      id,
      type: "escrow.disputed",
      network: "testnet",
      contractId,
      txHash: dispute.txHash,
      ledgerSeq: BigInt(FUND_LEDGER + 2),
      txIndex: 0,
      eventIndex: 0,
      occurredAt: new Date(),
      ignored: null,
    })

    // Past the coalescing window of the first run.
    const later = new Date(Date.now() + 60_000)
    expect(
      await processEvent(id, {
        ...OPTIONS,
        reconcile: reconcileOrder,
        now: later,
      })
    ).toBe("processed")
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
    expect(
      await db.escrowTransaction.findUniqueOrThrow({
        where: { txHash: dispute.txHash },
      })
    ).toMatchObject({ action: "DISPUTE", status: "CONFIRMED" })

    await lift()
    await reconcileOrder(order.id, OPTIONS)

    expect(await stored()).toMatchObject({ state: "IN_DISPUTE" })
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

  it("reads the whole trail and, past its bound, leaves the cut ledger out with no retry (FR-031)", async () => {
    const cut = FUND_LEDGER + 50
    tw.readEscrowDeposits.mockClear()
    tw.readEscrowDeposits.mockImplementation(async (_id, cursor?: string) => {
      const index = Number(cursor ?? 0)
      const ledgerSeq =
        index === MAX_TRAIL_PAGES - 1 ? cut : FUND_LEDGER + 100 - index
      return page([deposit(address(), "1", { ledgerSeq })], String(index + 1))
    })

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(lines.join("\n")).toContain(`"event":"reconcile.trail_truncated"`)
    expect(tw.readEscrowDeposits).toHaveBeenCalledTimes(MAX_TRAIL_PAGES)
    const ledgers = (await rows()).map(({ ledgerSeq }) => Number(ledgerSeq))
    expect(ledgers).not.toContain(cut)
    expect(ledgers).toHaveLength(MAX_TRAIL_PAGES - 1 + 1)
  })
})

describe("reconcileOrder, step 5: the balance (#57 T027)", () => {
  const SECOND = "0.4994589" // with the fund's 1.2345678: the T008 deposit, 1.7340267
  let second: ReturnType<typeof deposit>
  const payout = hash()
  const withdraw = hash()

  beforeEach(async () => {
    await reconcileOrder(order.id, OPTIONS)
    second = deposit(sellerAddress, SECOND, { ledgerSeq: FUND_LEDGER + 1 })
    tw.readEscrowDeposits.mockResolvedValue(
      page([second, deposit(sellerAddress, AMOUNT, { txHash: fund.txHash })])
    )
    tw.readOnChainBalance.mockResolvedValue("0")
    // Settled: what F-05 or F-06 will set when the release or the return lands.
    await db.order.update({
      where: { id: order.id },
      data: { state: "COMPLETED" },
    })
  })

  /** The T008 release and withdraw rows (research §3), every fee recorded. */
  async function settle(rows: readonly [string, string, string][]) {
    await db.moneyMovement.createMany({
      data: rows.map(([kind, amount, txHash]) => ({
        orderId: order.id,
        escrowId: escrow.id,
        kind: kind as "PAYOUT_TO_BUYER",
        amount,
        assetCode: order.assetCode,
        assetIssuer: order.assetIssuer,
        fromAddress: contractId,
        toAddress: buyerAddress,
        txHash,
        ledgerSeq: BigInt(FUND_LEDGER + 10),
        occurredAt: new Date(),
      })),
    })
  }
  const t008 = (): [string, string, string][] => [
    ["PAYOUT_TO_BUYER", "1.2179784", payout],
    ["PROTOCOL_FEE", "0.0037020", payout],
    ["PLATFORM_FEE", "0.0123402", payout],
    ["EXCESS_TO_SELLER", "0.4935061", withdraw],
    ["PROTOCOL_FEE", "0.0015000", withdraw],
    ["PLATFORM_FEE", "0.0050000", withdraw],
  ]
  const alerts = () =>
    db.auditLog.findMany({
      where: { action: "INTEGRITY_ALERT", entityId: order.id },
    })

  it("balances the T008 numbers: no alert", async () => {
    await settle(t008())

    expect((await reconcileOrder(order.id, OPTIONS)).complete).toBe(true)
    expect(tw.readOnChainBalance).toHaveBeenCalled()
    expect(await alerts()).toHaveLength(0)
  })

  it("alerts a short ledger once, without a hold (the withdraw's fees missing, G-11)", async () => {
    await settle(t008().slice(0, -2))

    await reconcileOrder(order.id, OPTIONS)
    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toMatchObject([
      {
        errorCode: "MONEY_MISMATCH",
        metadata: expect.objectContaining({
          hold: false,
          reason: "UNBALANCED",
        }),
      },
    ])
    expect((await stored()).holdAt).toBeNull()
  })

  it("stays balanced with a foreign token deposited (no row, no alert)", async () => {
    await settle(t008())
    tw.readEscrowDeposits.mockResolvedValue(
      page([
        deposit(address(), "9", {
          asset: StrKey.encodeContract(randomBytes(32)),
        }),
        second,
        deposit(sellerAddress, AMOUNT, { txHash: fund.txHash }),
      ])
    )

    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toHaveLength(0)
  })

  it("alerts a final order whose money left with no row", async () => {
    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toMatchObject([{ errorCode: "MONEY_MISMATCH" }])
  })

  it("skips the check while money is still in the escrow", async () => {
    await settle(t008().slice(0, -2))
    tw.readOnChainBalance.mockResolvedValue("0.0065000")

    await reconcileOrder(order.id, OPTIONS)

    expect(await alerts()).toHaveLength(0)
  })

  it("skips the check with a truncated trail", async () => {
    await settle(t008().slice(0, -2))
    tw.readOnChainBalance.mockClear()
    tw.readEscrowDeposits.mockImplementation(async (_id, cursor?: string) =>
      page(
        [
          deposit(address(), "1", {
            ledgerSeq: FUND_LEDGER + 100 - Number(cursor ?? 0),
          }),
        ],
        String(Number(cursor ?? 0) + 1)
      )
    )

    await reconcileOrder(order.id, OPTIONS)

    expect(tw.readOnChainBalance).not.toHaveBeenCalled()
    expect(await alerts()).toHaveLength(0)
  })

  it("reads no balance while the order is open", async () => {
    await settle(t008().slice(0, -2))
    await db.order.update({
      where: { id: order.id },
      data: { state: "IN_CUSTODY" },
    })
    tw.readOnChainBalance.mockClear()

    await reconcileOrder(order.id, OPTIONS)

    expect(tw.readOnChainBalance).not.toHaveBeenCalled()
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

  it("stops waiting for a webhook out of attempts: it no longer blocks the order (#60 E2E)", async () => {
    await reconcileOrder(order.id, OPTIONS)
    const never = await webhook(hash(), "escrow.deposited") // a hash no read will ever show
    await db.webhookEvent.update({
      where: { id: never },
      data: { status: "FAILED", attempts: MAX_ATTEMPTS },
    })
    await db.escrow.update({
      where: { id: escrow.id },
      data: { reconciledAt: null },
    })

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(await reconciledAt()).not.toBeNull()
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

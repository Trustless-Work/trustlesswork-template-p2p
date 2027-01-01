import { randomBytes } from "node:crypto"

import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Escrow, Order } from "@/generated/prisma/client"
import type { OrderState, SettlementIntent } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import type { DecimalAmount } from "@/types"

import { confirmEscrowTransaction, storeBuilt } from "./escrow-transactions"
import { advanceSettlement } from "./settlement"
import { acceptSettlement } from "./settlement-intent"
import {
  chain,
  deposit,
  effectsOf,
  resetChain,
  sightingOf,
  tw,
} from "./testing/settlement-chain"

const keys = vi.hoisted(() => ({
  platform: undefined as string | undefined,
  resolver: undefined as string | undefined,
}))
/** The read-model, for the reconciliation a party's dispute needs (T024). */
const readModel = vi.hoisted(() => ({
  readEscrowEvents: vi.fn(),
  readEscrowDeposits: vi.fn(),
  readEscrow: vi.fn(),
}))

vi.mock("@/lib/env/server-env-schema", async (original) => {
  const real = await original<typeof import("@/lib/env/server-env-schema")>()
  return {
    ...real,
    serverEnvSchema: new Proxy(real.serverEnvSchema, {
      get: (target, name, receiver) => {
        if (name === "PLATFORM_WALLET_SECRET_KEY") return keys.platform
        if (name === "SETTLEMENT_RESOLVER_SECRET_KEY") return keys.resolver
        return Reflect.get(target, name, receiver)
      },
    }),
  }
})
vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readLandedInvocation: vi.fn(),
  readTransactionEffects: vi.fn(),
  readTransactionSource: vi.fn(),
}))
vi.mock("@/lib/trustless-work/client", async () => {
  const fake = await import("./testing/settlement-chain")
  return { trustlessWork: vi.fn(() => ({ ...fake.tw, ...readModel })) }
})

const OPTIONS = { requestId: "settlement-test" }
const MINUTE = 60_000
const L = 6_500_000
const AMOUNT = "1.2440206"

let wallets: PlatformAddresses
let order: Order
let escrow: Escrow | null
let contractId: string
let lines: string[]

const advance = () => advanceSettlement(order.id, OPTIONS)
const current = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const history = () =>
  db.orderTransition.findMany({
    where: { orderId: order.id },
    orderBy: { sequence: "asc" },
  })
const rows = async () =>
  (await db.moneyMovement.findMany({ where: { orderId: order.id } }))
    .filter(({ kind }) => kind !== "DEPOSIT")
    .map(({ kind, amount }) => [kind, amount.toFixed(7)])
    .sort(([a], [b]) => a.localeCompare(b))
const platformRows = () =>
  db.escrowTransaction.findMany({
    where: { orderId: order.id, signerRole: "PLATFORM" },
    orderBy: { builtAt: "asc" },
  })
const landed = (fn: string) =>
  [...chain.landed.values()].filter(
    (tx) => tx.fn === fn && tx.status === "SUCCESS"
  ).length
const alerts = (reason?: string) =>
  db.auditLog.findMany({
    where: {
      action: "INTEGRITY_ALERT",
      entityId: order.id,
      ...(reason && { metadata: { path: ["reason"], equals: reason } }),
    },
  })

/** The calls one visit spent. */
async function visit() {
  const before = chain.calls.length
  const outcome = await advance()
  return { outcome, calls: chain.calls.length - before }
}

/** Visits until the order leaves its state, at most `max` times: the visits it took. */
async function settle(max = 8) {
  for (let count = 1; count <= max; count += 1) {
    const { calls } = await visit()
    expect(calls).toBeLessThanOrEqual(5)
    if ((await current()).closedAt !== null) return count
  }
  return max + 1
}

interface Setup {
  readonly state?: OrderState
  readonly intent?: SettlementIntent | null
  /** Escrow balance on the chain; null: no escrow at all. */
  readonly balance?: string | null
  readonly disputed?: boolean
  readonly intentAt?: Date
}

/** An order of two real Stellar accounts with its escrow on the fake chain, settling `intent`. */
async function settling({
  state = "IN_CUSTODY",
  intent = "BUYER_CANCELLATION",
  balance = AMOUNT,
  disputed = false,
  intentAt,
}: Setup = {}) {
  const seller = Keypair.random().publicKey()
  const buyer = Keypair.random().publicKey()
  const now = Date.now()
  order = await createOrder({
    sellerAddress: seller,
    buyerAddress: buyer,
    state,
    version: 3,
    assetAmount: AMOUNT,
    assetIssuer: Keypair.random().publicKey(),
    depositDeadlineAt: new Date(now + 10 * MINUTE),
    paymentDeadlineAt: state === "CREATED" ? null : new Date(now + 10 * MINUTE),
  })
  await db.offer.update({
    where: { id: order.offerId },
    data: { availableAmount: { decrement: order.assetAmount } },
  })
  escrow = null
  contractId = StrKey.encodeContract(randomBytes(32))
  if (balance !== null) {
    escrow = await db.escrow.create({
      data: {
        orderId: order.id,
        contractId,
        network: "testnet",
        deployTxHash: randomBytes(32).toString("hex"),
      },
    })
    chain.escrows.set(contractId, {
      balance: balance as DecimalAmount,
      isDisputed: disputed,
      resolved: false,
      released: false,
      seller,
      platform: wallets.platform,
      asset: { code: order.assetCode, issuer: order.assetIssuer },
      fees: {
        protocolFeePercent: order.protocolFeePercent.toFixed(),
        platformFeePercent: order.platformFeePercent.toFixed(),
      },
    })
  }
  if (state === "IN_CUSTODY" && escrow) {
    const fund = await createEscrowTransaction(order, {
      status: "CONFIRMED",
      escrowId: escrow.id,
      contractId,
      ledgerSeq: BigInt(L),
      confirmedAt: new Date(now - 20 * MINUTE),
    })
    await db.orderTransition.create({
      data: {
        orderId: order.id,
        sequence: 3,
        fromState: "CREATED",
        toState: "IN_CUSTODY",
        actorRole: "SELLER",
        actorId: order.sellerId,
        reason: "DEPOSIT_VERIFIED",
        escrowTransactionId: fund.id,
        requestId: "test",
      },
    })
  }
  if (intent === "BUYER_CANCELLATION" || intent === "SELLER_CANCELLATION") {
    const actor =
      intent === "BUYER_CANCELLATION"
        ? ({ role: "buyer", userId: order.buyerId } as const)
        : ({ role: "seller", userId: order.sellerId } as const)
    await acceptSettlement(order.id, intent, actor, {
      ...OPTIONS,
      declaration: { textVersion: "v1" },
      now: intentAt,
    })
  } else if (intent) {
    await db.order.update({
      where: { id: order.id },
      data: {
        settlementIntent: intent,
        settlementIntentAt: intentAt ?? new Date(),
      },
    })
  }
  order = await current()
  return order
}

/** E1's numbers (research §3): 1.2440206 → 0.0037320 + 0.0124402 + 1.2278484. */
const E1_ROWS = [
  ["PLATFORM_FEE", "0.0124402"],
  ["PROTOCOL_FEE", "0.0037320"],
  ["RETURN_TO_SELLER", "1.2278484"],
]

beforeEach(() => {
  lines = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line) => {
      lines.push(String(line))
    })
  }
  resetChain()
  const platform = Keypair.random()
  const resolver = Keypair.random()
  keys.platform = platform.secret()
  keys.resolver = resolver.secret()
  wallets = {
    platform: platform.publicKey(),
    settlementResolver: resolver.publicKey(),
    admin: Keypair.random().publicKey(),
    arbiter: Keypair.random().publicKey(),
  } as PlatformAddresses
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(
    wallets
  )
  vi.mocked(findTransaction).mockImplementation(async (hash: string) =>
    sightingOf(hash)
  )
  vi.mocked(readTransactionEffects).mockImplementation(
    async (hash: string) =>
      effectsOf(hash) as unknown as Awaited<
        ReturnType<typeof readTransactionEffects>
      >
  )
  const empty = { data: [], hasMore: false, nextCursor: null }
  readModel.readEscrowEvents.mockResolvedValue(empty)
  readModel.readEscrowDeposits.mockResolvedValue(empty)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(readModel)) mock.mockReset()
})

describe("advanceSettlement: the whole path (T023, FR-013–FR-019)", () => {
  it("a buyer's cancellation in custody: dispute, resolve, then CANCELLED with E1's money rows, ≤ 5 calls a visit", async () => {
    await settling()

    const first = await visit()
    expect(first).toEqual({ outcome: "waiting", calls: 4 })
    expect(chain.calls).toEqual([
      "readOnChainEscrow",
      "readOnChainBalance",
      "buildDispute",
      "sendTransaction",
    ])
    const second = await visit()
    expect(second).toEqual({ outcome: "waiting", calls: 4 })
    const third = await visit()
    expect(third).toEqual({ outcome: "settled", calls: 1 })

    expect(await current()).toMatchObject({
      state: "CANCELLED",
      settlementIntent: "BUYER_CANCELLATION",
    })
    expect(await rows()).toEqual(E1_ROWS)
    const moves = await history()
    expect(moves.map(({ toState }) => toState)).not.toContain("IN_DISPUTE")
    const [resolve] = (await platformRows()).filter(
      ({ action }) => action === "RESOLVE_DISPUTE"
    )
    expect(moves.at(-1)).toMatchObject({
      fromState: "IN_CUSTODY",
      toState: "CANCELLED",
      reason: "BUYER_CANCELLATION",
      actorRole: "BUYER",
      actorId: order.buyerId,
      escrowTransactionId: resolve?.id,
    })
    expect(await db.dispute.count({ where: { orderId: order.id } })).toBe(0)
    expect([landed("dispute_escrow"), landed("resolve_dispute")]).toEqual([
      1, 1,
    ])
    // The offer got its amount back (FR-005).
    const offer = await db.offer.findUniqueOrThrow({
      where: { id: order.offerId },
    })
    expect(offer.availableAmount.toFixed(7)).toBe(offer.totalAmount.toFixed(7))
    // Nothing more to do: a visit after the end spends nothing.
    expect(await visit()).toEqual({ outcome: "waiting", calls: 0 })
  })

  it.each([
    ["PAYMENT_TIMEOUT", "IN_CUSTODY", "PLATFORM"],
    ["DEPOSIT_TIMEOUT", "CREATED", "PLATFORM"],
    ["SELLER_CANCELLATION", "CREATED", "SELLER"],
    ["BUYER_CANCELLATION", "CREATED", "BUYER"],
  ] as const)(
    "%s in %s with funds: returned, then CANCELLED by the %s",
    async (intent, state, actorRole) => {
      await settling({ intent, state })

      expect(await settle()).toBe(3)

      expect(await rows()).toEqual(E1_ROWS)
      expect((await history()).at(-1)).toMatchObject({
        toState: "CANCELLED",
        reason: intent,
        actorRole,
      })
    }
  )

  it("in CREATED with no escrow: CANCELLED at once, no call (FR-005)", async () => {
    await settling({
      state: "CREATED",
      intent: "SELLER_CANCELLATION",
      balance: null,
    })

    expect(await visit()).toEqual({ outcome: "settled", calls: 0 })
    expect(await history()).toMatchObject([
      { fromState: "CREATED", toState: "CANCELLED", escrowTransactionId: null },
    ])
  })

  it("in CREATED, a live deposit build waits until the network ends it (FR-006, research §8.6)", async () => {
    await settling({ state: "CREATED", intent: "SELLER_CANCELLATION" })
    await createEscrowTransaction(order, {
      action: "FUND",
      status: "BUILT",
      escrowId: escrow?.id,
      contractId,
      expiresAt: new Date(Date.now() + 5 * MINUTE),
    })

    expect(await visit()).toEqual({ outcome: "waiting", calls: 0 })
    expect((await current()).state).toBe("CREATED")

    // The node passed its maxTime: it can never land.
    chain.nodeTime = new Date(Date.now() + 60 * MINUTE)
    expect(await visit()).toEqual({ outcome: "waiting", calls: 0 })
    expect((await visit()).calls).toBe(4)
    expect(await settle()).toBe(2)
    expect((await current()).state).toBe("CANCELLED")
  })

  it("the race: a confirmed fund whose check never moved the order, then the intent → the whole balance back, CANCELLED (FR-008)", async () => {
    await settling({ state: "CREATED", intent: null })
    await createEscrowTransaction(order, {
      action: "FUND",
      status: "CONFIRMED",
      escrowId: escrow?.id,
      contractId,
      ledgerSeq: BigInt(L),
    })
    await acceptSettlement(
      order.id,
      "BUYER_CANCELLATION",
      { role: "buyer", userId: order.buyerId },
      { ...OPTIONS, declaration: { textVersion: "v1" } }
    )

    expect(await settle()).toBe(3)

    expect(await current()).toMatchObject({ state: "CANCELLED" })
    expect(await rows()).toEqual(E1_ROWS)
    expect(chain.escrows.get(contractId)?.balance).toBe("0.0000000")
    expect((await history()).map(({ toState }) => toState)).toEqual([
      "CANCELLED",
    ])
  })
})

describe("advanceSettlement: a balance that is not what it should be (FR-007, FR-018, T025)", () => {
  it.each([
    ["not disputed", false],
    ["disputed", true],
  ])(
    "CREATED with 0.005, %s: CANCELLED with no on-chain step, the balance left for an operator (OD-B26)",
    async (_, disputed) => {
      await settling({
        state: "CREATED",
        intent: "SELLER_CANCELLATION",
        balance: "0.005",
        disputed,
      })

      expect(await visit()).toEqual({ outcome: "settled", calls: 2 })
      expect(await current()).toMatchObject({ state: "CANCELLED" })
      expect(await rows()).toEqual([])
      expect(chain.landed.size).toBe(0)
    }
  )

  it.each([
    ["balance 0", "0"],
    ["balance 0.0099999", "0.0099999"],
  ])(
    "IN_CUSTODY with %s: never cancelled without a return; one alert, no signature, no move",
    async (_, balance) => {
      await settling({ balance })

      for (let count = 0; count < 3; count += 1) {
        expect(await visit()).toEqual({ outcome: "waiting", calls: 2 })
      }

      expect((await current()).state).toBe("IN_CUSTODY")
      expect(await history()).toHaveLength(1)
      expect(await platformRows()).toEqual([])
      expect(await alerts("UNEXPECTED_BALANCE")).toHaveLength(1)
      expect((await current()).holdAt).toBeNull()
    }
  )

  it("IN_CUSTODY with no escrow read (chain null): one alert, no move", async () => {
    await settling({ intent: "PAYMENT_TIMEOUT", balance: null })

    await visit()
    await visit()

    expect((await current()).state).toBe("IN_CUSTODY")
    expect(await alerts("UNEXPECTED_BALANCE")).toHaveLength(1)
  })

  it("resolved on the chain with no resolve of ours: one alert, no signature, no move", async () => {
    await settling()
    const escrowOnChain = chain.escrows.get(contractId)!
    escrowOnChain.resolved = true
    escrowOnChain.balance = "0.0000000" as DecimalAmount

    await visit()
    await visit()

    expect((await current()).state).toBe("IN_CUSTODY")
    expect(await platformRows()).toEqual([])
    expect(await alerts("RESOLVED_ELSEWHERE")).toHaveLength(1)
  })

  it("resolved on the chain by our resolve whose row was not updated yet: found by hash, then the move, no alert", async () => {
    await settling()
    await visit()
    await visit()
    const [resolve] = (await platformRows()).filter(
      ({ action }) => action === "RESOLVE_DISPUTE"
    )
    expect(resolve?.status).toBe("SUBMITTED")
    expect(chain.escrows.get(contractId)?.resolved).toBe(true)

    expect(await settle()).toBe(1)
    expect(await alerts("RESOLVED_ELSEWHERE")).toEqual([])
    expect(await rows()).toEqual(E1_ROWS)
  })

  it("the balance changed after the resolve was built: it fails on the network (#17), the next visit resolves the new balance", async () => {
    await settling()
    await visit()
    chain.afterBuild = () => deposit(contractId, "0.02")

    await visit()
    await visit()
    expect(await settle()).toBe(1)

    const resolves = (await platformRows()).filter(
      ({ action }) => action === "RESOLVE_DISPUTE"
    )
    expect(resolves.map(({ status }) => status)).toEqual([
      "FAILED",
      "CONFIRMED",
    ])
    expect(await rows()).toEqual([
      ["PLATFORM_FEE", "0.0126402"],
      ["PROTOCOL_FEE", "0.0037920"],
      ["RETURN_TO_SELLER", "1.2475884"],
    ])
    expect(landed("dispute_escrow")).toBe(1)
  })
})

describe("advanceSettlement: a party's dispute (FR-020, research §8.3, T024)", () => {
  const event = (
    kind: string,
    payload: Record<string, unknown>,
    txHash: string,
    ledgerSeq: number,
    closedAt: Date
  ) => ({
    kind,
    actor: null,
    ledgerSeq: String(ledgerSeq),
    txHash,
    ledgerClosedAt: closedAt.toISOString(),
    payload,
  })

  /** The buyer's wallet disputed the escrow, landed at `closedAt`; the read-model shows it. */
  async function walletDispute(closedAt: Date) {
    chain.escrows.get(contractId)!.isDisputed = true
    const fund = await db.escrowTransaction.findFirstOrThrow({
      where: { orderId: order.id, action: "FUND" },
    })
    const dispute = event(
      "tw_dispute",
      { signer: order.buyerAddress, reason: "x" },
      randomBytes(32).toString("hex"),
      L + 10,
      closedAt
    )
    readModel.readEscrowEvents.mockResolvedValue({
      data: [
        event("tw_init", {}, escrow!.deployTxHash, L - 1, closedAt),
        event(
          "tw_fund",
          { funder: order.sellerAddress },
          fund.txHash,
          L,
          closedAt
        ),
        dispute,
      ],
      hasMore: false,
      nextCursor: null,
    })
    return dispute
  }

  it("landed before the intent: it wins by ledger time; the intent is dropped with the move; no funds move", async () => {
    const accepted = new Date(Date.now() - 5 * MINUTE)
    await settling({ intentAt: accepted })
    const dispute = await walletDispute(new Date(accepted.getTime() - 1000))

    expect((await visit()).outcome).toBe("settled")

    expect(await current()).toMatchObject({
      state: "IN_DISPUTE",
      settlementIntent: null,
      settlementIntentAt: null,
    })
    const moves = await history()
    expect(moves.at(-1)).toMatchObject({
      fromState: "IN_CUSTODY",
      toState: "IN_DISPUTE",
      reason: "PARTY_DISPUTE",
      actorRole: "BUYER",
    })
    const adopted = await db.escrowTransaction.findUniqueOrThrow({
      where: { txHash: dispute.txHash },
    })
    expect(moves.at(-1)?.escrowTransactionId).toBe(adopted.id)
    expect(await platformRows()).toEqual([])
    expect(chain.landed.size).toBe(0)
    expect(await rows()).toEqual([])
  })

  it("landed after the intent: refused by the lock and alerted without a hold; no second dispute; resolved to the seller", async () => {
    const accepted = new Date(Date.now() - 5 * MINUTE)
    await settling({ intentAt: accepted })
    await walletDispute(new Date(accepted.getTime() + 1000))

    expect((await visit()).outcome).toBe("waiting")
    const [alert] = await alerts()
    expect(alert).toMatchObject({ errorCode: "OUTSIDE_ACTION_NOT_ALLOWED" })
    expect((await current()).holdAt).toBeNull()

    expect(await settle()).toBe(2)
    expect(await current()).toMatchObject({ state: "CANCELLED" })
    expect(chain.calls).not.toContain("buildDispute")
    expect(await rows()).toEqual(E1_ROWS)
    expect((await history()).map(({ toState }) => toState)).toEqual([
      "IN_CUSTODY",
      "CANCELLED",
    ])
  })

  it("not judged yet (the read-model does not show it): waits, never resolves it blind", async () => {
    await settling()
    chain.escrows.get(contractId)!.isDisputed = true

    await visit()
    await visit()

    expect(await platformRows()).toEqual([])
    expect((await current()).state).toBe("IN_CUSTODY")
  })
})

describe("advanceSettlement: a crash after every step resumes (T026, SC-004, FR-017)", () => {
  async function expectEnd() {
    expect(await current()).toMatchObject({ state: "CANCELLED" })
    expect([landed("dispute_escrow"), landed("resolve_dispute")]).toEqual([
      1, 1,
    ])
    expect(await rows()).toEqual(E1_ROWS)
    expect(await history()).toHaveLength(2)
  }

  /** A platform build stored as `storeBuilt` leaves it, then the process dies before the send. */
  async function builtOnly(action: "DISPUTE" | "RESOLVE_DISPUTE") {
    const { unsignedXdr } =
      action === "DISPUTE"
        ? await tw.buildDispute({
            contractId,
            signer: wallets.platform,
            reason: `CANCELLATION ${order.id}`,
          })
        : await tw.buildResolveDispute({
            contractId,
            disputeResolver: wallets.settlementResolver,
            distributions: [{ address: order.sellerAddress, amount: AMOUNT }],
          })
    const signer =
      action === "DISPUTE" ? wallets.platform : wallets.settlementResolver
    await storeBuilt(
      order.id,
      {
        action,
        unsignedXdr,
        signer: { role: "platform", userId: null, address: signer },
        contractId,
        escrowId: escrow?.id,
      },
      { requestId: "crash", assertAllowed: () => {} }
    )
  }

  /** The process that sent `action` was killed: its row stays as the claim left it. */
  async function killedAfterClaim(action: "DISPUTE" | "RESOLVE_DISPUTE") {
    const row = (await platformRows()).find((tx) => tx.action === action)
    expect(row).toMatchObject({ status: "SUBMITTED", confirmedAt: null })
    chain.unseen.clear()
  }

  it("after the intent only", async () => {
    await settling()
    expect(await settle()).toBe(3)
    await expectEnd()
  })

  it("dispute BUILT: the live build is sent, not built again", async () => {
    await settling()
    await builtOnly("DISPUTE")
    chain.calls.length = 0

    expect(await settle()).toBe(3)
    expect(chain.calls.filter((call) => call === "buildDispute")).toEqual([])
    await expectEnd()
  })

  it("dispute BUILT past its expiry: the network ends it, then a new one", async () => {
    await settling()
    await builtOnly("DISPUTE")
    const [stale] = await platformRows()
    await db.escrowTransaction.update({
      where: { id: stale!.id },
      data: { expiresAt: new Date(Date.now() - MINUTE) },
    })
    chain.nodeTime = new Date(Date.now() + 60 * MINUTE)

    expect(await settle()).toBe(3)
    expect(
      (
        await db.escrowTransaction.findUniqueOrThrow({
          where: { id: stale!.id },
        })
      ).status
    ).toBe("EXPIRED")
    await expectEnd()
  })

  it("dispute SUBMITTED and never sent: only the network ends it, then a new one", async () => {
    await settling()
    chain.crashBeforeSend = true
    await visit()
    expect(chain.landed.size).toBe(0)
    const [claimed] = await platformRows()
    expect(claimed?.status).toBe("SUBMITTED")

    // Not seen while the node is before its maxTime: nothing new is built.
    expect(await visit()).toEqual({ outcome: "waiting", calls: 0 })
    chain.nodeTime = new Date(Date.now() + 60 * MINUTE)

    expect(await settle()).toBe(3)
    expect(
      (
        await db.escrowTransaction.findUniqueOrThrow({
          where: { id: claimed!.id },
        })
      ).status
    ).toBe("EXPIRED")
    await expectEnd()
  })

  it("dispute landed, the row never updated (killed after the network took it): found by hash", async () => {
    await settling()
    chain.crashAfterLanding = true
    await visit()
    expect(landed("dispute_escrow")).toBe(1)
    await killedAfterClaim("DISPUTE")

    expect(await settle()).toBe(2)
    await expectEnd()
  })

  it("dispute CONFIRMED", async () => {
    await settling()
    await visit()
    const [dispute] = await platformRows()
    await confirmEscrowTransaction(dispute!.id, {
      ...OPTIONS,
      deferSteps: true,
    })

    expect(await settle()).toBe(2)
    await expectEnd()
  })

  it("resolve BUILT: the live build is sent, not built again", async () => {
    await settling()
    await visit()
    const [dispute] = await platformRows()
    await confirmEscrowTransaction(dispute!.id, {
      ...OPTIONS,
      deferSteps: true,
    })
    await builtOnly("RESOLVE_DISPUTE")
    chain.calls.length = 0

    expect(await settle()).toBe(2)
    expect(
      chain.calls.filter((call) => call === "buildResolveDispute")
    ).toEqual([])
    await expectEnd()
  })

  it("resolve landed, the row never updated: found by hash and moved in the same visit", async () => {
    await settling()
    await visit()
    chain.crashAfterLanding = true
    await visit()
    expect(landed("resolve_dispute")).toBe(1)
    await killedAfterClaim("RESOLVE_DISPUTE")

    expect(await settle()).toBe(1)
    await expectEnd()
  })

  it("resolve CONFIRMED without its move", async () => {
    await settling()
    await visit()
    await visit()
    const resolve = (await platformRows()).find(
      ({ action }) => action === "RESOLVE_DISPUTE"
    )
    await confirmEscrowTransaction(resolve!.id, {
      ...OPTIONS,
      deferSteps: true,
    })
    expect((await current()).state).toBe("IN_CUSTODY")

    expect(await settle()).toBe(1)
    await expectEnd()
  })
})

describe("advanceSettlement: hold and lock (T027, FR-027, OD-B20, T009)", () => {
  it("a held order pauses at its next step, spending nothing, and goes on after the lift", async () => {
    await settling()
    await visit()
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "TEST" },
    })

    expect(await visit()).toEqual({ outcome: "waiting", calls: 0 })
    expect(await visit()).toEqual({ outcome: "waiting", calls: 0 })

    await db.order.update({
      where: { id: order.id },
      data: { holdAt: null, holdCode: null },
    })
    expect(await settle()).toBe(2)
    expect((await current()).state).toBe("CANCELLED")
  })

  it("a visit that read the chain before another's dispute landed sends no second one (the re-check under the lock)", async () => {
    await settling()
    const build = tw.buildDispute
    let open = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const spy = vi
      .spyOn(tw, "buildDispute")
      .mockImplementationOnce(async (args) => {
        await gate
        return build(args)
      })
    const late = advance()
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1))

    // Another visit sends its dispute, and it is confirmed, meanwhile.
    await advance()
    const [dispute] = await platformRows()
    await confirmEscrowTransaction(dispute!.id, {
      ...OPTIONS,
      deferSteps: true,
    })
    open()

    expect(await late).toBe("waiting")
    const disputes = (await platformRows()).filter(
      ({ action, status }) => action === "DISPUTE" && status !== "BUILT"
    )
    expect(disputes).toHaveLength(1)
    expect(landed("dispute_escrow")).toBe(1)
    expect(
      chain.calls.filter((call) => call === "sendTransaction")
    ).toHaveLength(1)
  })

  it("two visits at once, at every step: one dispute, one resolve, one move", async () => {
    await settling()
    for (let round = 0; round < 4; round += 1) {
      await Promise.all([advance(), advance()])
    }

    expect(await current()).toMatchObject({ state: "CANCELLED" })
    expect([landed("dispute_escrow"), landed("resolve_dispute")]).toEqual([
      1, 1,
    ])
    expect(await history()).toHaveLength(2)
    expect(await rows()).toEqual(E1_ROWS)
  })

  it("never logs a key", async () => {
    await settling()
    await settle()
    expect(lines.join("\n")).not.toContain(keys.platform)
    expect(lines.join("\n")).not.toContain(keys.resolver)
  })
})

import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { db } from "@/lib/db"
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import { serverEnv } from "@/lib/env/server"
import {
  findTransaction,
  readLandedInvocation,
  readTransactionEffects,
  readTransactionSource,
} from "@/lib/stellar-network"

import {
  confirmEscrowTransaction,
  storeBuilt,
  submitEscrowTransaction,
} from "./escrow-transactions"
import { reconcileOrder } from "./reconciliation"
import { acceptSettlement } from "./settlement-intent"
import {
  fromWallet,
  lands,
  type Market,
  openOrder,
  orderIn,
  sent,
} from "./testing/limits-market"
import {
  chain,
  deposit,
  partyXdr,
  effectsOf,
  landedInvocationOf,
  resetChain,
  sightingOf,
  sourceOf,
  tw,
} from "./testing/settlement-chain"
import { advanceLimit } from "./time-limits"

const keys = vi.hoisted(() => ({
  platform: undefined as string | undefined,
  resolver: undefined as string | undefined,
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
  return { trustlessWork: vi.fn(() => fake.tw) }
})

const OPTIONS = { requestId: "limits-test" }
const MINUTE = 60_000
const MS = 1

let wallets: PlatformAddresses
/** The deadline of every test: the real clock when it starts, so builds are still valid. */
let D: Date
let m: Market

const at = (offset: number) => new Date(D.getTime() + offset)
const visit = async (offset = 0) => {
  const before = chain.calls.length
  const outcome = await advanceLimit(m.order.id, {
    ...OPTIONS,
    now: at(offset),
  })
  return { outcome, calls: chain.calls.length - before }
}
const current = () => db.order.findUniqueOrThrow({ where: { id: m.order.id } })
const history = () =>
  db.orderTransition.findMany({
    where: { orderId: m.order.id },
    orderBy: { sequence: "asc" },
  })
const lastMove = async () => (await history()).at(-1)
const landed = (fn: string, status = "SUCCESS") =>
  [...chain.landed.values()].filter(
    (tx) =>
      tx.fn === fn && tx.status === status && tx.contractId === m.contractId
  ).length
const alerts = () =>
  db.auditLog.findMany({
    where: { action: "INTEGRITY_ALERT", entityId: m.order.id },
  })
const reconcile = async () => {
  const calls = chain.calls.length
  const result = await reconcileOrder(m.order.id, OPTIONS)
  chain.calls.length = calls
  return result
}
/** Visits until the order is closed, at most `max` times, each within 5 calls. */
async function settle(offset: number, max = 8) {
  for (let count = 1; count <= max; count += 1) {
    const { calls } = await visit(offset)
    expect(calls).toBeLessThanOrEqual(5)
    if ((await current()).closedAt !== null) return count
  }
  return max + 1
}
const inCustody = (deadline = D) =>
  orderIn("IN_CUSTODY", {
    at: new Date(D.getTime() - 30 * MINUTE),
    deadline,
    platform: wallets.platform,
  })
const paymentMarked = (deadline = D) =>
  orderIn("PAYMENT_MARKED", {
    at: new Date(D.getTime() - 30 * MINUTE),
    deadline,
    platform: wallets.platform,
  })
const created = (withEscrow = true) =>
  openOrder({ withEscrow, depositDeadlineAt: D, platform: wallets.platform })

beforeEach(async () => {
  await parkOpenWork()
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  resetChain()
  D = new Date(Math.ceil(Date.now() / 1000) * 1000)
  chain.now = D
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
  vi.mocked(findTransaction).mockImplementation(async (hash) =>
    sightingOf(hash)
  )
  vi.mocked(readTransactionEffects).mockImplementation(
    async (hash) =>
      effectsOf(hash) as unknown as Awaited<
        ReturnType<typeof readTransactionEffects>
      >
  )
  vi.mocked(readLandedInvocation).mockImplementation(async (hash) =>
    landedInvocationOf(hash)
  )
  vi.mocked(readTransactionSource).mockImplementation(async (hash) =>
    sourceOf(hash)
  )
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("T032 deposit timeout", () => {
  it("nothing sent, no escrow: not before the deadline; at it, CANCELLED by the platform with no call, the offer's amount back once", async () => {
    m = await created(false)
    const offer = () =>
      db.offer.findUniqueOrThrow({ where: { id: m.order.offerId } })
    const before = (await offer()).availableAmount

    expect(await visit(-MS)).toEqual({ outcome: "waiting", calls: 0 })
    expect((await current()).settlementIntent).toBeNull()

    expect(await visit(0)).toEqual({ outcome: "settled", calls: 0 })
    expect(await current()).toMatchObject({
      state: "CANCELLED",
      settlementIntent: "DEPOSIT_TIMEOUT",
    })
    expect(await lastMove()).toMatchObject({
      reason: "DEPOSIT_TIMEOUT",
      actorRole: "PLATFORM",
      actorId: null,
      toState: "CANCELLED",
    })
    expect(await visit(MS)).toEqual({ outcome: "waiting", calls: 0 })
    expect((await offer()).availableAmount.toFixed()).toBe(
      before.plus(m.order.assetAmount).toFixed()
    )
  })

  it("1 ms after the deadline acts the same", async () => {
    m = await created(false)
    expect((await visit(MS)).outcome).toBe("settled")
    expect((await current()).state).toBe("CANCELLED")
  })

  it("a fund sent 1 ms before the deadline and confirmed much later gives custody", async () => {
    m = await created()
    const { xdr } = await sent(m, "FUND", m.seller, at(-MS))
    lands(xdr, at(-MS))

    expect((await visit(10 * MINUTE)).outcome).toBe("waiting")
    expect(await current()).toMatchObject({
      state: "IN_CUSTODY",
      settlementIntent: null,
    })
    expect(await lastMove()).toMatchObject({
      reason: "DEPOSIT_VERIFIED",
      toState: "IN_CUSTODY",
    })
  })

  it("a fund sent in time but not seen yet waits, and gives custody once seen", async () => {
    m = await created()
    const { xdr, txHash } = await sent(m, "FUND", m.seller, at(-MINUTE))
    lands(xdr, at(-MINUTE))
    chain.unseen.add(txHash)

    expect((await visit(MINUTE)).outcome).toBe("waiting")
    expect(await current()).toMatchObject({
      state: "CREATED",
      settlementIntent: null,
    })

    chain.unseen.delete(txHash)
    await visit(2 * MINUTE)
    expect((await current()).state).toBe("IN_CUSTODY")
  })

  it("a fund confirmed in time whose deposit is not indexed yet waits for the read-model", async () => {
    m = await created()
    const { row, xdr } = await sent(m, "FUND", m.seller, at(-MINUTE))
    lands(xdr, at(-MINUTE))
    chain.indexedUpTo = chain.ledger
    await confirmEscrowTransaction(row.id, { ...OPTIONS, deferSteps: true })

    expect((await visit(MINUTE)).outcome).toBe("waiting")
    expect((await current()).settlementIntent).toBeNull()

    chain.indexedUpTo = null
    await visit(2 * MINUTE)
    expect((await current()).state).toBe("IN_CUSTODY")
  })

  it("a fund that failed on the network never blocks the limit: nothing to return, CANCELLED", async () => {
    m = await created()
    const fund = await sent(m, "FUND", m.seller, at(-MINUTE))
    chain.refuseNext = true
    lands(fund.xdr, at(-MINUTE))

    expect((await visit(MINUTE)).outcome).toBe("decided")
    expect(
      await db.escrowTransaction.findUniqueOrThrow({
        where: { id: fund.row.id },
      })
    ).toMatchObject({ status: "FAILED" })
    expect(await settle(2 * MINUTE)).toBe(1)
    expect((await current()).state).toBe("CANCELLED")
  })

  it("a deposit of 0.03 from a wallet, no fund: DEPOSIT_TIMEOUT returns it to the seller", async () => {
    m = await created()
    deposit(m.contractId, "0.0300000", m.seller.publicKey())

    expect(await visit(0)).toMatchObject({ outcome: "decided", calls: 0 })
    expect(await settle(MINUTE)).toBeLessThanOrEqual(4)
    expect(await current()).toMatchObject({
      state: "CANCELLED",
      settlementIntent: "DEPOSIT_TIMEOUT",
    })
    expect(landed("dispute_escrow")).toBe(1)
    expect(landed("resolve_dispute")).toBe(1)
    expect(chain.escrows.get(m.contractId)!.balance).toBe("0.0000000")
    expect(await lastMove()).toMatchObject({
      reason: "DEPOSIT_TIMEOUT",
      actorRole: "PLATFORM",
    })
  })

  it("an escrow with nothing in it: CANCELLED without a signature", async () => {
    m = await created()
    expect((await visit(0)).outcome).toBe("decided")
    expect(await settle(MINUTE)).toBe(1)
    expect((await current()).state).toBe("CANCELLED")
    expect(landed("dispute_escrow")).toBe(0)
  })
})

describe("T033 payment timeout", () => {
  it("no notice: not before the deadline; at it, PAYMENT_TIMEOUT by the platform, then the USDC back to the seller", async () => {
    m = await inCustody()
    expect(await visit(-MS)).toEqual({ outcome: "waiting", calls: 0 })

    expect(await visit(0)).toEqual({ outcome: "decided", calls: 1 })
    expect((await current()).settlementIntent).toBe("PAYMENT_TIMEOUT")
    expect(await settle(MINUTE)).toBeLessThanOrEqual(4)
    expect(await current()).toMatchObject({ state: "CANCELLED" })
    expect(await lastMove()).toMatchObject({
      reason: "PAYMENT_TIMEOUT",
      actorRole: "PLATFORM",
      toState: "CANCELLED",
    })
    expect(landed("resolve_dispute")).toBe(1)
  })

  it("a notice sent 1 ms before the deadline and confirmed later moves to PAYMENT_MARKED", async () => {
    m = await inCustody()
    const { xdr } = await sent(m, "MARK_PAID", m.buyer, at(-MS))
    lands(xdr, at(-MS))

    expect((await visit(5 * MINUTE)).outcome).toBe("waiting")
    expect(await current()).toMatchObject({
      state: "PAYMENT_MARKED",
      settlementIntent: null,
    })
  })

  it("a notice sent in time and not seen yet waits; once it failed on the network the limit goes on", async () => {
    m = await inCustody()
    const { txHash } = await sent(m, "MARK_PAID", m.buyer, at(-MINUTE))

    expect((await visit(MINUTE)).outcome).toBe("waiting")
    expect((await current()).settlementIntent).toBeNull()

    // Never landed, and the node is past its time bound: it can never land.
    chain.nodeTime = at(10 * MINUTE)
    expect((await visit(11 * MINUTE)).outcome).toBe("decided")
    expect(
      await db.escrowTransaction.findFirstOrThrow({ where: { txHash } })
    ).toMatchObject({ status: "EXPIRED" })
  })

  it("a notice sent from the wallet in time and seen only after the deadline moves the order by its ledger time", async () => {
    m = await inCustody()
    const hash = fromWallet(m, "MARK_PAID", m.buyer, at(-MINUTE))

    // The limit runs first: the escrow reads payment_marked, nothing judged it yet.
    expect(await visit(10 * MINUTE)).toEqual({ outcome: "waiting", calls: 1 })
    expect((await current()).settlementIntent).toBeNull()

    await reconcile()
    expect(await current()).toMatchObject({
      state: "PAYMENT_MARKED",
      settlementIntent: null,
    })
    const notice = await db.escrowTransaction.findFirstOrThrow({
      where: { txHash: hash },
    })
    expect(notice.submittedAt).toEqual(at(-MINUTE))
    expect(await visit(11 * MINUTE)).toEqual({ outcome: "waiting", calls: 0 })
  })

  it("a notice sent from the wallet after the deadline is refused without a hold; the limit goes on", async () => {
    m = await inCustody()
    fromWallet(m, "MARK_PAID", m.buyer, at(MINUTE))
    await reconcile()
    expect((await current()).state).toBe("IN_CUSTODY")
    expect(await alerts()).toEqual([
      expect.objectContaining({ errorCode: "OUTSIDE_ACTION_NOT_ALLOWED" }),
    ])
    expect((await current()).holdAt).toBeNull()

    expect((await visit(2 * MINUTE)).outcome).toBe("decided")
    expect((await current()).settlementIntent).toBe("PAYMENT_TIMEOUT")
  })

  it("a notice that landed before custody never blocks the limit", async () => {
    m = await inCustody()
    const custody = (await history()).find(
      ({ reason }) => reason === "DEPOSIT_VERIFIED"
    )!
    const fund = await db.escrowTransaction.findUniqueOrThrow({
      where: { id: custody.escrowTransactionId! },
    })
    const early = await sent(m, "MARK_PAID", m.buyer, at(-40 * MINUTE))
    await db.escrowTransaction.update({
      where: { id: early.row.id },
      data: {
        status: "CONFIRMED",
        ledgerSeq: fund.ledgerSeq! - BigInt(1),
        confirmedAt: at(-40 * MINUTE),
      },
    })

    expect((await visit(0)).outcome).toBe("decided")
  })

  it("a wallet dispute sent before the deadline and seen later wins: IN_DISPUTE, the intent dropped", async () => {
    m = await inCustody()
    fromWallet(m, "DISPUTE", m.buyer, at(-MINUTE))

    expect((await visit(MINUTE)).outcome).toBe("decided")
    const next = await visit(2 * MINUTE)
    expect(next.outcome).toBe("settled")
    expect(next.calls).toBeLessThanOrEqual(5)
    expect(await current()).toMatchObject({
      state: "IN_DISPUTE",
      settlementIntent: null,
    })
    expect(await lastMove()).toMatchObject({ reason: "PARTY_DISPUTE" })
    expect(landed("resolve_dispute")).toBe(0)
  })

  it("a wallet dispute sent after the deadline, before the platform acts: refused, alerted without a hold, the USDC back (OD-B25)", async () => {
    m = await inCustody()
    fromWallet(m, "DISPUTE", m.buyer, at(MINUTE))

    expect((await visit(2 * MINUTE)).outcome).toBe("decided")
    expect(await settle(3 * MINUTE)).toBeLessThanOrEqual(4)
    expect(await current()).toMatchObject({ state: "CANCELLED", holdAt: null })
    expect(await lastMove()).toMatchObject({ reason: "PAYMENT_TIMEOUT" })
    expect(await alerts()).toEqual([
      expect.objectContaining({ errorCode: "OUTSIDE_ACTION_NOT_ALLOWED" }),
    ])
    expect(landed("resolve_dispute")).toBe(1)
    expect(await db.dispute.count({ where: { orderId: m.order.id } })).toBe(0)
  })
})

describe("T034 confirmation timeout", () => {
  const disputes = () => db.dispute.findMany({ where: { orderId: m.order.id } })

  it("not before the deadline; at it, one platform dispute, then IN_DISPUTE with one Dispute row", async () => {
    m = await paymentMarked()
    expect(await visit(-MS)).toEqual({ outcome: "waiting", calls: 0 })

    expect(await visit(0)).toEqual({ outcome: "decided", calls: 3 })
    expect(landed("dispute_escrow")).toBe(1)
    const reason = [...chain.landed.values()].find(
      (tx) => tx.fn === "dispute_escrow"
    )
    expect(reason).toBeDefined()

    expect(await visit(MINUTE)).toEqual({ outcome: "settled", calls: 0 })
    expect(await current()).toMatchObject({
      state: "IN_DISPUTE",
      settlementIntent: null,
    })
    expect(await lastMove()).toMatchObject({
      reason: "CONFIRMATION_TIMEOUT",
      actorRole: "PLATFORM",
      toState: "IN_DISPUTE",
    })
    expect(await disputes()).toEqual([
      expect.objectContaining({
        reason: "CONFIRMATION_TIMEOUT",
        openedByRole: "PLATFORM",
        openedById: null,
      }),
    ])
    expect(await visit(2 * MINUTE)).toEqual({ outcome: "waiting", calls: 0 })
    expect(landed("dispute_escrow")).toBe(1)
  })

  it("the dispute's reason names the timeout and the order", async () => {
    m = await paymentMarked()
    await visit(0)
    const row = await db.escrowTransaction.findFirstOrThrow({
      where: { orderId: m.order.id, action: "DISPUTE", signerRole: "PLATFORM" },
    })
    expect(row).toMatchObject({ signerAddress: wallets.platform })
    const call = landedInvocationOf(row.txHash).call
    expect(call?.args[1]).toBe(`CONFIRMATION_TIMEOUT ${m.order.id}`)
  })

  it("a release sent 1 ms before the deadline and confirmed later completes the order; no dispute", async () => {
    m = await paymentMarked()
    const { xdr } = await sent(m, "APPROVE_AND_RELEASE", m.seller, at(-MS))
    lands(xdr, at(-MS))

    expect((await visit(5 * MINUTE)).outcome).toBe("waiting")
    expect((await current()).state).toBe("COMPLETED")
    expect(landed("dispute_escrow")).toBe(0)
    expect(await disputes()).toEqual([])
  })

  it("a release sent in time, still not seen, holds the dispute back", async () => {
    m = await paymentMarked()
    const { xdr, txHash } = await sent(
      m,
      "APPROVE_AND_RELEASE",
      m.seller,
      at(-MINUTE)
    )
    lands(xdr, at(-MINUTE))
    chain.unseen.add(txHash)

    expect((await visit(MINUTE)).outcome).toBe("waiting")
    expect(chain.calls).not.toContain("buildDispute")
    chain.unseen.delete(txHash)
    await visit(2 * MINUTE)
    expect((await current()).state).toBe("COMPLETED")
  })

  it("a release sent in time that failed on the network never blocks the limit", async () => {
    m = await paymentMarked()
    const { xdr } = await sent(m, "APPROVE_AND_RELEASE", m.seller, at(-MINUTE))
    chain.refuseNext = true
    lands(xdr, at(-MINUTE))

    expect((await visit(MINUTE)).outcome).toBe("decided")
    expect(landed("dispute_escrow")).toBe(1)
  })

  it("a release sent from the wallet in time and seen late: no dispute; reconciliation completes it by its ledger time", async () => {
    m = await paymentMarked()
    fromWallet(m, "APPROVE_AND_RELEASE", m.seller, at(-MINUTE))

    expect(await visit(MINUTE)).toEqual({ outcome: "waiting", calls: 1 })
    expect(chain.calls).not.toContain("buildDispute")
    await reconcile()
    expect((await current()).state).toBe("COMPLETED")
  })

  it("a release that lands between the chain read and our dispute: the dispute fails, the order is never cancelled nor disputed", async () => {
    m = await paymentMarked()
    chain.afterBuild = () => {
      fromWallet(m, "APPROVE_AND_RELEASE", m.seller, at(-MS))
    }

    expect((await visit(0)).outcome).toBe("waiting")
    expect(landed("dispute_escrow", "FAILED")).toBe(1)
    expect(landed("dispute_escrow")).toBe(0)
    expect(await current()).toMatchObject({
      state: "PAYMENT_MARKED",
      settlementIntent: null,
    })

    expect(await visit(MINUTE)).toEqual({ outcome: "waiting", calls: 1 })
    await reconcile()
    expect((await current()).state).toBe("COMPLETED")
    expect(await disputes()).toEqual([])
  })

  it("a party's dispute already on the escrow: no dispute of ours; reconciliation opens it", async () => {
    m = await paymentMarked()
    fromWallet(m, "DISPUTE", m.buyer, at(-MINUTE))

    expect(await visit(MINUTE)).toEqual({ outcome: "waiting", calls: 1 })
    expect(chain.calls).not.toContain("buildDispute")
    await reconcile()
    expect(await current()).toMatchObject({ state: "IN_DISPUTE" })
    expect(await lastMove()).toMatchObject({ reason: "PARTY_DISPUTE" })
  })

  it("crash after the build was stored: the next run sends that same build", async () => {
    m = await paymentMarked()
    const { unsignedXdr } = await tw.buildDispute({
      contractId: m.contractId,
      signer: wallets.platform,
      reason: `CONFIRMATION_TIMEOUT ${m.order.id}`,
    })
    const { transaction } = await storeBuilt(
      m.order.id,
      {
        action: "DISPUTE",
        unsignedXdr,
        signer: { role: "platform", userId: null, address: wallets.platform },
        contractId: m.contractId,
        escrowId: m.escrow!.id,
      },
      { ...OPTIONS, assertAllowed: () => {} }
    )
    chain.calls.length = 0

    expect(await visit(0)).toEqual({ outcome: "decided", calls: 2 })
    expect(chain.calls).not.toContain("buildDispute")
    expect(chain.landed.get(transaction.txHash)?.status).toBe("SUCCESS")
  })

  it("crash after the claim, before the send: it waits until the build can never land, then sends one new dispute", async () => {
    m = await paymentMarked()
    chain.crashBeforeSend = true
    await visit(0).catch(() => {})
    expect(landed("dispute_escrow")).toBe(0)

    expect((await visit(MINUTE)).outcome).toBe("waiting")
    expect(chain.calls.filter((c) => c === "buildDispute")).toHaveLength(1)

    chain.nodeTime = at(10 * MINUTE)
    const claimed = await db.escrowTransaction.findFirstOrThrow({
      where: { orderId: m.order.id, action: "DISPUTE" },
    })
    await confirmEscrowTransaction(claimed.id, OPTIONS)
    chain.now = at(10 * MINUTE)
    expect((await visit(10 * MINUTE)).outcome).toBe("decided")
    expect(await visit(11 * MINUTE)).toMatchObject({ outcome: "settled" })
    expect(landed("dispute_escrow")).toBe(1)
    expect(await disputes()).toHaveLength(1)
  })

  it("crash after the dispute landed, before the row knew: the next run confirms it, no second dispute", async () => {
    m = await paymentMarked()
    chain.crashAfterLanding = true
    await visit(0).catch(() => {})
    expect(landed("dispute_escrow")).toBe(1)

    const hash = [...chain.unseen][0]
    expect((await visit(MINUTE)).outcome).toBe("waiting")
    chain.unseen.delete(hash)
    expect((await visit(2 * MINUTE)).outcome).toBe("settled")
    expect(landed("dispute_escrow")).toBe(1)
    expect(await disputes()).toHaveLength(1)
  })

  it("crash after the confirmation by hash, before its effect: the next run applies it", async () => {
    m = await paymentMarked()
    await visit(0)
    const row = await db.escrowTransaction.findFirstOrThrow({
      where: { orderId: m.order.id, action: "DISPUTE" },
    })
    await confirmEscrowTransaction(row.id, { ...OPTIONS, deferSteps: true })
    expect((await current()).state).toBe("PAYMENT_MARKED")

    expect((await visit(MINUTE)).outcome).toBe("settled")
    expect(await disputes()).toHaveLength(1)
  })

  it("two runs at once send one dispute", async () => {
    m = await paymentMarked()
    const outcomes = await Promise.all([
      advanceLimit(m.order.id, { ...OPTIONS, now: at(0) }),
      advanceLimit(m.order.id, { ...OPTIONS, now: at(0) }),
    ])

    expect(outcomes.filter((o) => o === "decided")).toHaveLength(1)
    expect(landed("dispute_escrow")).toBe(1)
    expect(
      await db.escrowTransaction.count({
        where: {
          orderId: m.order.id,
          action: "DISPUTE",
          status: { in: ["SUBMITTED", "CONFIRMED"] },
        },
      })
    ).toBe(1)
    await visit(MINUTE)
    expect(await disputes()).toHaveLength(1)
  })

  it("without the platform keys nothing is built or sent", async () => {
    m = await paymentMarked()
    keys.platform = undefined

    expect(await visit(MINUTE)).toEqual({ outcome: "waiting", calls: 0 })
    expect(
      await db.escrowTransaction.count({
        where: { orderId: m.order.id, action: "DISPUTE" },
      })
    ).toBe(0)
  })
})

describe("T035 never by time", () => {
  it("held, in dispute or final: nothing; once the hold is lifted, the next run acts", async () => {
    m = await inCustody()
    await db.order.update({
      where: { id: m.order.id },
      data: { holdAt: at(-MINUTE), holdCode: "TEST" },
    })
    expect(await visit(MINUTE)).toEqual({ outcome: "waiting", calls: 0 })
    expect((await current()).settlementIntent).toBeNull()

    await db.order.update({
      where: { id: m.order.id },
      data: { holdAt: null, holdCode: null },
    })
    expect((await visit(2 * MINUTE)).outcome).toBe("decided")

    for (const state of ["IN_DISPUTE", "COMPLETED", "CANCELLED"] as const) {
      m = await inCustody()
      await db.order.update({ where: { id: m.order.id }, data: { state } })
      expect(await visit(60 * MINUTE)).toEqual({
        outcome: "waiting",
        calls: 0,
      })
      expect(await current()).toMatchObject({ state, settlementIntent: null })
    }
  })

  it("an accepted cancellation is not overtaken by the timeout: its settlement goes on", async () => {
    m = await inCustody()
    await acceptSettlement(
      m.order.id,
      "BUYER_CANCELLATION",
      { role: "buyer", userId: m.order.buyerId },
      { ...OPTIONS, declaration: { textVersion: "v1" }, now: at(-MINUTE) }
    )
    await settle(MINUTE)
    expect(await lastMove()).toMatchObject({ reason: "BUYER_CANCELLATION" })
  })
})

describe("a person at the exact deadline against the timeout, on the real database", () => {
  const FN = {
    FUND: "fund_escrow",
    MARK_PAID: "change_milestone_status",
    APPROVE_AND_RELEASE: "approve_and_release_milestones",
  } as const

  /** The person's step built for them, signed in their wallet, then sent through the app. */
  async function race(action: keyof typeof FN, signer: Keypair, lead: number) {
    const xdr = partyXdr(
      FN[action],
      signer.publicKey(),
      m.contractId,
      "1.2440206"
    )
    const envelope = TransactionBuilder.fromXDR(xdr, Networks.TESTNET)
    const row = await db.escrowTransaction.create({
      data: {
        orderId: m.order.id,
        escrowId: m.escrow!.id,
        contractId: m.contractId,
        action,
        signerRole: signer === m.seller ? "SELLER" : "BUYER",
        signerAddress: signer.publicKey(),
        txHash: envelope.hash().toString("hex"),
        unsignedXdr: xdr,
        requestId: "race",
        expiresAt: new Date(D.getTime() + 4 * MINUTE),
      },
    })
    envelope.sign(signer)
    const userId = signer === m.seller ? m.order.sellerId : m.order.buyerId
    const session = {
      id: "race",
      userId,
      walletAddress: signer.publicKey(),
      displayName: null,
      isArbiter: false,
    }
    // The deadline is the real clock now: the person sends just before it, the timeout runs at it.
    D = new Date(Date.now() + lead)
    await db.order.update({
      where: { id: m.order.id },
      data:
        m.order.state === "CREATED"
          ? { depositDeadlineAt: D }
          : m.order.state === "IN_CUSTODY"
            ? { paymentDeadlineAt: D }
            : { confirmationDeadlineAt: D },
    })
    const [person, limit] = await Promise.allSettled([
      submitEscrowTransaction(
        session,
        m.order.id,
        row.id,
        envelope.toXDR(),
        OPTIONS
      ),
      advanceLimit(m.order.id, { ...OPTIONS, now: D }),
    ])
    // Whatever was sent is settled by hash, then the limit runs again, later.
    await confirmEscrowTransaction(row.id, OPTIONS).catch(() => {})
    await advanceLimit(m.order.id, { ...OPTIONS, now: at(MINUTE) })
    return {
      person,
      limit,
      row: await db.escrowTransaction.findUniqueOrThrow({
        where: { id: row.id },
      }),
    }
  }

  const sentOk = (row: { status: string }) =>
    row.status === "CONFIRMED" || row.status === "SUBMITTED"

  // 40 ms before the deadline the person usually wins; at it (-1 ms), the timeout always does.
  for (const [round, lead] of [40, 40, -1].entries()) {
    it(`deposit against the deposit timeout (${round}: person ${lead} ms before)`, async () => {
      m = await created()
      const { row } = await race("FUND", m.seller, lead)
      if (lead < 0) expect(row.status).toBe("BUILT")
      const order = await current()
      if (sentOk(row)) {
        expect(order).toMatchObject({
          state: "IN_CUSTODY",
          settlementIntent: null,
        })
      } else {
        expect(order.settlementIntent).toBe("DEPOSIT_TIMEOUT")
        expect(landed("fund_escrow")).toBe(0)
      }
    })

    it(`notice against the payment timeout (${round}: person ${lead} ms before)`, async () => {
      m = await inCustody()
      const { row } = await race("MARK_PAID", m.buyer, lead)
      if (lead < 0) expect(row.status).toBe("BUILT")
      const order = await current()
      if (sentOk(row)) {
        expect(order).toMatchObject({
          state: "PAYMENT_MARKED",
          settlementIntent: null,
        })
      } else {
        expect(order.settlementIntent).toBe("PAYMENT_TIMEOUT")
        expect(landed("change_milestone_status")).toBe(0)
      }
    })

    it(`release against the confirmation timeout (${round}: person ${lead} ms before)`, async () => {
      m = await paymentMarked()
      const { row } = await race("APPROVE_AND_RELEASE", m.seller, lead)
      if (lead < 0) expect(row.status).toBe("BUILT")
      const order = await current()
      if (sentOk(row)) {
        expect(order.state).toBe("COMPLETED")
        expect(landed("dispute_escrow")).toBe(0)
      } else {
        expect(landed("approve_and_release_milestones")).toBe(0)
        expect(landed("dispute_escrow")).toBe(1)
      }
      expect(await db.dispute.count({ where: { orderId: m.order.id } })).toBe(
        order.state === "IN_DISPUTE" ? 1 : 0
      )
    })

    it(`cancellation against the payment timeout (${round}: person ${lead} ms before)`, async () => {
      m = await inCustody()
      D = new Date(Date.now() + lead)
      await db.order.update({
        where: { id: m.order.id },
        data: { paymentDeadlineAt: D },
      })
      const [cancel, limit] = await Promise.allSettled([
        acceptSettlement(
          m.order.id,
          "BUYER_CANCELLATION",
          { role: "buyer", userId: m.order.buyerId },
          {
            ...OPTIONS,
            declaration: { textVersion: "v1" },
            now: lead > 0 ? at(-MS) : D,
          }
        ),
        advanceLimit(m.order.id, { ...OPTIONS, now: D }),
      ])
      const order = await current()
      const won =
        cancel.status === "fulfilled" ? "BUYER_CANCELLATION" : "PAYMENT_TIMEOUT"
      expect(order.settlementIntent).toBe(won)
      if (won === "BUYER_CANCELLATION") {
        expect(limit).toMatchObject({ status: "fulfilled", value: "waiting" })
      }
      if (lead < 0) expect(won).toBe("PAYMENT_TIMEOUT")
    })
  }
})

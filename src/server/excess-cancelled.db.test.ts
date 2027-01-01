import { randomBytes } from "node:crypto"

import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { MovementKind } from "@/domain/money-movements"
import type { Escrow, Order } from "@/generated/prisma/client"
import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import type { DecimalAmount } from "@/types"

import { confirmEscrowTransaction } from "./escrow-transactions"
import { returnExcess } from "./excess"
import {
  chain,
  deposit,
  effectsOf,
  resetChain,
  sightingOf,
} from "./testing/settlement-chain"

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

const OPTIONS = { requestId: "excess-cancelled-test" }
const DAY = 24 * 3600_000
const L = 6_700_000

let wallets: PlatformAddresses
let order: Order
let escrow: Escrow
let contractId: string

const current = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const history = () =>
  db.orderTransition.findMany({
    where: { orderId: order.id },
    orderBy: { sequence: "asc" },
  })
const platformRows = () =>
  db.escrowTransaction.findMany({
    where: { orderId: order.id, signerRole: "PLATFORM" },
    orderBy: { builtAt: "asc" },
  })
const outRows = async () =>
  (await db.moneyMovement.findMany({ where: { orderId: order.id } }))
    .filter(({ kind }) => kind !== "DEPOSIT")
    .map(({ kind, amount }) => [kind, amount.toFixed(7)])
    .sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y))

async function money(kind: MovementKind, amount: string) {
  await db.moneyMovement.create({
    data: {
      orderId: order.id,
      escrowId: escrow.id,
      kind,
      amount,
      assetCode: order.assetCode,
      assetIssuer: order.assetIssuer,
      fromAddress: kind === "DEPOSIT" ? order.sellerAddress : contractId,
      toAddress: kind === "DEPOSIT" ? contractId : order.sellerAddress,
      txHash: randomBytes(32).toString("hex"),
      ledgerSeq: BigInt(L),
      occurredAt: new Date(),
    },
  })
}

/** Sends one step and lands it: the calls it spent and the step's action. */
async function step(now = new Date()) {
  const before = chain.calls.length
  const outcome = await returnExcess(order.id, { ...OPTIONS, now })
  const calls = chain.calls.length - before
  const [sent] = (await platformRows()).filter(
    ({ status }) => status === "SUBMITTED"
  )
  if (sent) await confirmEscrowTransaction(sent.id, OPTIONS)
  return { outcome, calls, action: sent?.action ?? null }
}

/**
 * A `CANCELLED` order of two real accounts, closed `closedAgo` ms ago. `settled`: its cancellation
 * resolved the escrow and paid the seller 1.2440206 (E1's rows); otherwise it was cancelled in
 * `CREATED` with 0.005 left and the escrow never disputed (`OD-B26`).
 */
async function cancelled({ settled = true, closedAgo = DAY } = {}) {
  const seller = Keypair.random().publicKey()
  order = await createOrder({
    sellerAddress: seller,
    buyerAddress: Keypair.random().publicKey(),
    assetIssuer: Keypair.random().publicKey(),
    state: "CANCELLED",
    version: 4,
    assetAmount: "1.2440206",
    closedAt: new Date(Date.now() - closedAgo),
  })
  await db.orderTransition.create({
    data: {
      orderId: order.id,
      sequence: 4,
      fromState: settled ? "IN_CUSTODY" : "CREATED",
      toState: "CANCELLED",
      actorRole: "BUYER",
      actorId: order.buyerId,
      reason: "BUYER_CANCELLATION",
      requestId: "test",
    },
  })
  contractId = StrKey.encodeContract(randomBytes(32))
  escrow = await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })
  chain.escrows.set(contractId, {
    balance: (settled ? "0" : "0.005") as DecimalAmount,
    isDisputed: false,
    resolved: settled,
    released: false,
    seller,
    platform: wallets.platform,
    asset: { code: order.assetCode, issuer: order.assetIssuer },
    fees: {
      protocolFeePercent: order.protocolFeePercent.toFixed(),
      platformFeePercent: order.platformFeePercent.toFixed(),
    },
  })
  if (settled) {
    await money("DEPOSIT", "1.2440206")
    await money("PROTOCOL_FEE", "0.0037320")
    await money("PLATFORM_FEE", "0.0124402")
    await money("RETURN_TO_SELLER", "1.2278484")
  } else {
    await money("DEPOSIT", "0.005")
  }
  order = await current()
}

/** A late deposit: on the chain and in the rows, as reconciliation records it (Shared, T007). */
async function lateDeposit(amount: string) {
  deposit(contractId, amount)
  await money("DEPOSIT", amount)
}

beforeEach(() => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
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
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("returnExcess on a CANCELLED order (T029, FR-041, OD-B26)", () => {
  it("resolved by its cancellation: a late 0.02 is withdrawn to the seller, once, and the order never changes", async () => {
    await cancelled()
    const before = { order: await current(), history: await history() }
    await lateDeposit("0.02")

    expect(await step()).toEqual({
      outcome: "sent",
      calls: 4,
      action: "WITHDRAW_EXCESS",
    })
    // Measured on testnet (research §3): 0.02 → 0.0000600 + 0.0002000 + 0.0197400.
    expect(await outRows()).toEqual([
      ["EXCESS_TO_SELLER", "0.0197400"],
      ["PLATFORM_FEE", "0.0002000"],
      ["PLATFORM_FEE", "0.0124402"],
      ["PROTOCOL_FEE", "0.0000600"],
      ["PROTOCOL_FEE", "0.0037320"],
      ["RETURN_TO_SELLER", "1.2278484"],
    ])
    expect(chain.escrows.get(contractId)?.balance).toBe("0.0000000")

    // Never twice: the rows show nothing left, so no call at all.
    expect(await step()).toEqual({ outcome: "none", calls: 0, action: null })
    expect(await current()).toEqual(before.order)
    expect(await history()).toEqual(before.history)
  })

  it("never disputed (cancelled in CREATED): dispute, then resolve at the next visit; RETURN_TO_SELLER counts, nothing more", async () => {
    await cancelled({ settled: false })
    const before = { order: await current(), history: await history() }
    await lateDeposit("0.02")

    expect(await step()).toEqual({
      outcome: "sent",
      calls: 4,
      action: "DISPUTE",
    })
    expect(chain.escrows.get(contractId)?.isDisputed).toBe(true)
    expect(await outRows()).toEqual([])

    expect(await step()).toEqual({
      outcome: "sent",
      calls: 4,
      action: "RESOLVE_DISPUTE",
    })
    // The whole balance, the 0.005 with it: 0.025 → fees, the rest to the seller.
    expect(await outRows()).toEqual([
      ["PLATFORM_FEE", "0.0002500"],
      ["PROTOCOL_FEE", "0.0000750"],
      ["RETURN_TO_SELLER", "0.0246750"],
    ])

    expect(await step()).toEqual({ outcome: "none", calls: 0, action: null })
    expect(await current()).toEqual(before.order)
    expect(await history()).toEqual(before.history)
    const [dispute] = await platformRows()
    expect(dispute).toMatchObject({
      action: "DISPUTE",
      signerAddress: wallets.platform,
      status: "CONFIRMED",
    })
  })

  it.each([
    ["closed exactly 7 days ago, 0.01 → sent", 7 * DAY, "0.01", "sent"],
    ["closed 7 days and 1 ms ago → none", 7 * DAY + 1, "0.02", "none"],
    ["0.0099999 late → none", DAY, "0.0099999", "none"],
  ] as const)("%s", async (_, closedAgo, amount, outcome) => {
    const now = new Date()
    await cancelled({ closedAgo })
    await db.order.update({
      where: { id: order.id },
      data: { closedAt: new Date(now.getTime() - closedAgo) },
    })
    await lateDeposit(amount)

    const result = await step(now)
    expect(result.outcome).toBe(outcome)
    if (outcome === "none") expect(result.calls).toBe(0)
  })

  it("two runs at once: one return", async () => {
    await cancelled()
    await lateDeposit("0.02")

    const outcomes = await Promise.all([
      returnExcess(order.id, OPTIONS),
      returnExcess(order.id, OPTIONS),
    ])

    expect(outcomes.filter((outcome) => outcome === "sent")).toHaveLength(1)
    expect(
      chain.calls.filter((call) => call === "sendTransaction")
    ).toHaveLength(1)
  })

  it("a held order, or no platform key for the dispute: no step", async () => {
    await cancelled({ settled: false })
    await lateDeposit("0.02")
    keys.platform = undefined

    expect(await returnExcess(order.id, OPTIONS)).toBe("unavailable")
    expect(await platformRows()).toEqual([])

    keys.platform = Keypair.random().secret()
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "TEST" },
    })
    expect(await step()).toEqual({ outcome: "none", calls: 0, action: null })
  })
})

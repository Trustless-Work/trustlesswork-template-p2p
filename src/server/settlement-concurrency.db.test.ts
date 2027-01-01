import { randomBytes } from "node:crypto"

import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import type { DecimalAmount } from "@/types"

import { confirmEscrowTransaction } from "./escrow-transactions"
import {
  newSchedulerMemory,
  realOperations,
  runTick,
  type TickOperations,
} from "./scheduler"
import { advanceSettlement } from "./settlement"
import { acceptSettlement } from "./settlement-intent"
import {
  chain,
  effectsOf,
  resetChain,
  sightingOf,
  tw,
} from "./testing/settlement-chain"

/**
 * T009 (FR-037): two scheduler runs at once on the same database, with the real settlement driver
 * (#77: `dueLimits` and `advanceLimit` of `time-limits.ts`, `advanceSettlement`) on a fake network.
 */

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

/** E1's balance (research §3). */
const BALANCE = "1.2440206"

let wallets: PlatformAddresses

const sends = () => chain.calls.filter((call) => call === "sendTransaction")
const landedOf = (fn: string) =>
  [...chain.landed.values()].filter((tx) => tx.fn === fn)

async function cancelledInCustody(): Promise<string> {
  const seller = Keypair.random().publicKey()
  const order = await createOrder({
    sellerAddress: seller,
    buyerAddress: Keypair.random().publicKey(),
    assetIssuer: Keypair.random().publicKey(),
    state: "IN_CUSTODY",
    assetAmount: BALANCE,
    paymentDeadlineAt: new Date(Date.now() + 10 * 60_000),
  })
  await db.offer.update({
    where: { id: order.offerId },
    data: { availableAmount: { decrement: order.assetAmount } },
  })
  const contractId = StrKey.encodeContract(randomBytes(32))
  await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })
  chain.escrows.set(contractId, {
    balance: BALANCE as DecimalAmount,
    isDisputed: false,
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
  await acceptSettlement(
    order.id,
    "BUYER_CANCELLATION",
    { role: "buyer", userId: order.buyerId },
    { requestId: "t009", declaration: { textVersion: "v1" } }
  )
  return order.id
}

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  await parkOpenWork()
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

describe("T009: two scheduler runs at once (FR-037)", () => {
  it("each cancelled order gets one DISPUTE, one RESOLVE_DISPUTE and one transition; the money rows once", async () => {
    const orders = await Promise.all(
      Array.from({ length: 3 }, () => cancelledInCustody())
    )
    // The real settlement driver; reconciliation and excess are other tests' business.
    const operations: TickOperations = {
      ...realOperations,
      process: async () => "confirmed",
      reconcile: async () => "confirmed",
      returnExcess: async () => "none",
      hasExcessSigner: () => false,
    }
    const memories = [newSchedulerMemory(), newSchedulerMemory()]

    for (let round = 0; round < 8; round += 1) {
      await Promise.all(
        memories.map((memory, run) =>
          runTick({
            memory,
            operations,
            requestId: `t009-${round}-${run}`,
            random: () => 0,
          })
        )
      )
    }

    for (const orderId of orders) {
      const rows = await db.escrowTransaction.findMany({ where: { orderId } })
      const sent = rows.filter(({ status }) => status !== "BUILT")
      expect(sent.map(({ action }) => action).sort()).toEqual([
        "DISPUTE",
        "RESOLVE_DISPUTE",
      ])
      expect(sent.every(({ status }) => status === "CONFIRMED")).toBe(true)
      const transitions = await db.orderTransition.findMany({
        where: { orderId },
      })
      expect(transitions).toHaveLength(1)
      expect(transitions[0]).toMatchObject({
        fromState: "IN_CUSTODY",
        toState: "CANCELLED",
        reason: "BUYER_CANCELLATION",
      })
      expect(await db.moneyMovement.count({ where: { orderId } })).toBe(3)
      expect(await db.dispute.count({ where: { orderId } })).toBe(0)
    }
    expect(sends()).toHaveLength(2 * orders.length)
    expect(landedOf("dispute_escrow")).toHaveLength(orders.length)
  })

  it("a run that read the chain before the other's dispute landed sends no second one (the re-check under the lock)", async () => {
    const orderId = await cancelledInCustody()
    const build = tw.buildDispute
    let open = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    // Run B reads the chain (not disputed) and gets its build, which takes seconds to come back.
    const spy = vi
      .spyOn(tw, "buildDispute")
      .mockImplementationOnce(async (args) => {
        const built = await build(args)
        await gate
        return built
      })
    const options = { requestId: "t009-race", now: new Date() }
    const late = advanceSettlement(orderId, options)
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1))

    // Run A sends its dispute, and it is confirmed, meanwhile.
    expect(await advanceSettlement(orderId, options)).toBe("waiting")
    const [dispute] = await db.escrowTransaction.findMany({
      where: { orderId, action: "DISPUTE" },
    })
    await confirmEscrowTransaction(dispute!.id, {
      ...options,
      deferSteps: true,
    })
    open()

    expect(await late).toBe("waiting")
    const disputes = await db.escrowTransaction.findMany({
      where: { orderId, action: "DISPUTE", status: { not: "BUILT" } },
    })
    expect(disputes.map(({ status }) => status)).toEqual(["CONFIRMED"])
    expect(sends()).toHaveLength(1)
    expect(landedOf("dispute_escrow")).toHaveLength(1)
  })
})

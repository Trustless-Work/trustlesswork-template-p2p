import { randomBytes } from "node:crypto"

import { Keypair } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { db } from "@/lib/db"
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import {
  findTransaction,
  readLandedInvocation,
  readTransactionEffects,
  readTransactionSource,
} from "@/lib/stellar-network"

import {
  LIMITS_CALLS,
  newSchedulerMemory,
  runTick,
  type SchedulerMemory,
  TICK_TW_CALLS,
  type TickSummary,
} from "./scheduler"
import { acceptSettlement } from "./settlement-intent"
import { type Market, openOrder, orderIn } from "./testing/limits-market"
import {
  chain,
  effectsOf,
  landedInvocationOf,
  resetChain,
  sightingOf,
  sourceOf,
} from "./testing/settlement-chain"

/**
 * T036 (FR-030, SC-003): the bound of the time limits with the real scheduler and the real driver
 * (`dueLimits`, `advanceLimit`, reconciliation, confirmation by hash) on a fake network, a run each
 * minute of a fake clock.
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

const MINUTE = 60_000

let wallets: PlatformAddresses
let D: Date
let memory: SchedulerMemory
let summaries: TickSummary[]

const stateOf = async (markets: readonly Market[]) =>
  (
    await db.order.findMany({
      where: { id: { in: markets.map(({ order }) => order.id) } },
      select: { state: true, settlementIntent: true },
    })
  ).map(({ state, settlementIntent }) => ({ state, settlementIntent }))

/** The run of minute `k` after the deadline (k = 1 is the first run at or after it). */
async function tick(k: number): Promise<TickSummary> {
  const now = new Date(D.getTime() + (k - 1) * MINUTE)
  chain.now = now
  const summary = await runTick({
    requestId: `t036-${k}`,
    now,
    memory,
    random: () => 0,
  })
  expect(summary.twCalls).toBeLessThanOrEqual(TICK_TW_CALLS)
  summaries.push(summary)
  return summary
}

/** Runs each minute until every order reaches `state`: the run that got there. */
async function ticksUntil(
  markets: readonly Market[],
  state: string,
  max = 10
): Promise<number> {
  for (let k = 1; k <= max; k += 1) {
    await tick(k)
    if ((await stateOf(markets)).every((order) => order.state === state)) {
      return k
    }
  }
  return max + 1
}

const several = (
  count: number,
  state: "IN_CUSTODY" | "PAYMENT_MARKED"
): Promise<Market[]> =>
  Promise.all(
    Array.from({ length: count }, () =>
      orderIn(state, {
        at: new Date(D.getTime() - 30 * MINUTE),
        deadline: D,
        platform: wallets.platform,
      })
    )
  )

/** Closed orders whose reconciliation is due: they keep the closed share busy every run. */
async function closedShareBusy(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const market = await orderIn("IN_CUSTODY", {
      at: new Date(D.getTime() - 50 * MINUTE),
      deadline: new Date(D.getTime() + 600 * MINUTE),
      platform: wallets.platform,
    })
    await db.order.update({
      where: { id: market.order.id },
      data: { state: "COMPLETED", closedAt: new Date(D.getTime() - MINUTE) },
    })
  }
}

beforeEach(async () => {
  await parkOpenWork()
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  resetChain()
  D = new Date(Math.ceil(Date.now() / 1000) * 1000)
  chain.now = D
  memory = newSchedulerMemory()
  summaries = []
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

describe("T036 the bound (FR-030, SC-003)", () => {
  it("3 orders past the payment deadline: decided at the first run, CANCELLED by the 5th", async () => {
    const markets = await several(3, "IN_CUSTODY")
    await closedShareBusy(2)

    const first = await tick(1)
    expect(first.limits.decided).toBe(3)
    expect(
      (await stateOf(markets)).every(
        (order) => order.settlementIntent === "PAYMENT_TIMEOUT"
      )
    ).toBe(true)
    let k = 1
    while (
      k < 10 &&
      !(await stateOf(markets)).every((order) => order.state === "CANCELLED")
    ) {
      k += 1
      await tick(k)
    }
    expect(k).toBeLessThanOrEqual(5)
    expect(summaries.every((summary) => summary.twCalls <= TICK_TW_CALLS)).toBe(
      true
    )
  })

  it("3 orders past the confirmation deadline: decided at the first run, IN_DISPUTE by the 4th", async () => {
    const markets = await several(3, "PAYMENT_MARKED")
    await closedShareBusy(2)

    expect((await tick(1)).limits.decided).toBe(3)
    let k = 1
    while (
      k < 10 &&
      !(await stateOf(markets)).every((order) => order.state === "IN_DISPUTE")
    ) {
      k += 1
      await tick(k)
    }
    expect(k).toBeLessThanOrEqual(4)
    expect(
      await db.dispute.count({
        where: { orderId: { in: markets.map(({ order }) => order.id) } },
      })
    ).toBe(3)
  })

  it("6 orders past the payment deadline: at most one run more", async () => {
    const markets = await several(6, "IN_CUSTODY")
    await closedShareBusy(2)

    expect(await ticksUntil(markets, "CANCELLED")).toBeLessThanOrEqual(6)
    // The limits step never spends more than its share.
    for (const summary of summaries) {
      expect(summary.twCalls).toBeLessThanOrEqual(TICK_TW_CALLS)
    }
    expect(LIMITS_CALLS).toBe(15)
  })

  it("orders waiting for a deposit build to end never push the others out", async () => {
    // 30 cancelled orders whose deposit build is still valid: due, nothing to do (0 calls) yet.
    for (let index = 0; index < 30; index += 1) {
      const market = await openOrder({
        depositDeadlineAt: new Date(D.getTime() + 60 * MINUTE),
        platform: wallets.platform,
      })
      await db.escrowTransaction.create({
        data: {
          orderId: market.order.id,
          action: "FUND",
          signerRole: "SELLER",
          signerAddress: market.seller.publicKey(),
          txHash: randomBytes(32).toString("hex"),
          requestId: "t036",
          expiresAt: new Date(D.getTime() + 600 * MINUTE),
        },
      })
      await acceptSettlement(
        market.order.id,
        "SELLER_CANCELLATION",
        { role: "seller", userId: market.order.sellerId },
        { requestId: "t036", now: new Date(D.getTime() - MINUTE) }
      )
    }
    const markets = await several(3, "IN_CUSTODY")

    const decided = async () =>
      (await stateOf(markets)).filter(
        (order) => order.settlementIntent === "PAYMENT_TIMEOUT"
      ).length
    await tick(1)
    if ((await decided()) < 3) await tick(2)
    expect(await decided()).toBe(3)
  })
})

describe("T035 a fixed clock far past every deadline", () => {
  it("only timeouts, by the platform with their reason; PAYMENT_MARKED never COMPLETED or CANCELLED, IN_DISPUTE never moved, a held order never started", async () => {
    const noEscrow = await openOrder({
      withEscrow: false,
      depositDeadlineAt: D,
      platform: wallets.platform,
    })
    const unfunded = await openOrder({
      depositDeadlineAt: D,
      platform: wallets.platform,
    })
    const [custody, held] = await several(2, "IN_CUSTODY")
    const [marked, disputed] = await several(2, "PAYMENT_MARKED")
    await db.order.update({
      where: { id: held.order.id },
      data: { holdAt: D, holdCode: "TEST" },
    })
    await db.order.update({
      where: { id: disputed.order.id },
      data: { state: "IN_DISPUTE" },
    })
    const all = [noEscrow, unfunded, custody, held, marked, disputed]
    const before = await db.orderTransition.count({
      where: { orderId: { in: all.map(({ order }) => order.id) } },
    })

    const fixed = new Date(D.getTime() + 24 * 3600_000)
    chain.now = fixed
    for (let run = 0; run < 8; run += 1) {
      await runTick({
        requestId: `t035-${run}`,
        now: fixed,
        memory,
        random: () => 0,
      })
    }

    const stateOfOne = async ({ order }: Market) =>
      db.order.findUniqueOrThrow({ where: { id: order.id } })
    expect((await stateOfOne(noEscrow)).state).toBe("CANCELLED")
    expect((await stateOfOne(unfunded)).state).toBe("CANCELLED")
    expect((await stateOfOne(custody)).state).toBe("CANCELLED")
    expect(await stateOfOne(held)).toMatchObject({
      state: "IN_CUSTODY",
      settlementIntent: null,
    })
    expect((await stateOfOne(marked)).state).toBe("IN_DISPUTE")
    expect((await stateOfOne(disputed)).state).toBe("IN_DISPUTE")
    for (const market of [held, disputed]) {
      expect(
        await db.escrowTransaction.count({
          where: { orderId: market.order.id, signerRole: "PLATFORM" },
        })
      ).toBe(0)
    }

    const moves = await db.orderTransition.findMany({
      where: {
        orderId: { in: all.map(({ order }) => order.id) },
        reason: {
          in: ["DEPOSIT_TIMEOUT", "PAYMENT_TIMEOUT", "CONFIRMATION_TIMEOUT"],
        },
      },
    })
    expect(moves).toHaveLength(4)
    expect(
      moves.every(
        ({ actorRole, actorId }) => actorRole === "PLATFORM" && actorId === null
      )
    ).toBe(true)
    const others = await db.orderTransition.count({
      where: { orderId: { in: all.map(({ order }) => order.id) } },
    })
    expect(others - before).toBe(4)
  })
})

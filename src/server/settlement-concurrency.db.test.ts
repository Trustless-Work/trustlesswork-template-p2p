import { randomBytes } from "node:crypto"

import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TRUSTLESS_WORK_FEE_ADDRESS } from "@/domain/escrow-config"
import {
  disputeReason,
  nextSettlementStep,
  type SettlementChain,
} from "@/domain/settlement"
import type { Prisma } from "@/generated/prisma/client"
import type { EscrowAction } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { createOrder } from "@/lib/db/testing/records"
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import type { DecimalAmount } from "@/types"

import {
  applyStepEffect,
  confirmEscrowTransaction,
  storeBuilt,
} from "./escrow-transactions"
import {
  orderDispute,
  orderResolveToSeller,
  platformSubmit,
} from "./platform-signer"
import {
  type LimitOutcome,
  newSchedulerMemory,
  realOperations,
  runTick,
  type TickOperations,
} from "./scheduler"
import { acceptSettlement } from "./settlement-intent"

/**
 * T009 (FR-037): two scheduler runs at once on the same database. The real settlement driver is
 * #77/#78's: `settle` below is a stand-in made only of the Shared pieces (`nextSettlementStep`,
 * `storeBuilt`, `platformSubmit` with the strict call checks, `confirmEscrowTransaction`,
 * `applyStepEffect`), so the test proves what those pieces guarantee when two runs race.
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

/** The escrows on the fake network, by contract. E1's balance (research §3). */
const BALANCE = "1.2440206" as DecimalAmount
interface FakeEscrow {
  isDisputed: boolean
  resolved: boolean
  balance: DecimalAmount
}
const chain = new Map<string, FakeEscrow>()
/** Transactions the fake network took, by hash. */
const landed = new Map<string, { fn: string; contractId: string }>()
let sequence = 20_000

function invocationOf(signedXdr: string) {
  const envelope = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET)
  const operation = envelope.operations[0] as Operation.InvokeHostFunction
  const call = operation.func.invokeContract()
  return {
    hash: envelope.hash().toString("hex"),
    fn: call.functionName().toString(),
    contractId: StrKey.encodeContract(
      Buffer.from(call.contractAddress().contractId() as unknown as Buffer)
    ),
  }
}

const tw = {
  buildDispute: vi.fn(
    async ({ contractId, signer, reason }: Record<string, string>) => ({
      unsignedXdr: built(signer, contractId, "dispute_escrow", [
        new Address(signer).toScVal(),
        nativeToScVal(reason, { type: "string" }),
      ]),
    })
  ),
  buildResolveDispute: vi.fn(
    async ({
      contractId,
      disputeResolver,
      distributions,
    }: {
      contractId: string
      disputeResolver: string
      distributions: { address: string; amount: string }[]
    }) => ({
      unsignedXdr: built(disputeResolver, contractId, "resolve_dispute", [
        new Address(disputeResolver).toScVal(),
        new Address(TRUSTLESS_WORK_FEE_ADDRESS).toScVal(),
        xdr.ScVal.scvMap(
          distributions.map(
            ({ address, amount }) =>
              new xdr.ScMapEntry({
                key: new Address(address).toScVal(),
                val: nativeToScVal(BigInt(amount.replace(".", "")), {
                  type: "i128",
                }),
              })
          )
        ),
      ]),
    })
  ),
  sendTransaction: vi.fn(async (signedXdr: string) => {
    const { hash, fn, contractId } = invocationOf(signedXdr)
    landed.set(hash, { fn, contractId })
    const escrow = chain.get(contractId)
    if (escrow && fn === "dispute_escrow") escrow.isDisputed = true
    if (escrow && fn === "resolve_dispute") {
      Object.assign(escrow, { isDisputed: false, resolved: true, balance: "0" })
    }
    return { result: "submitted", txHash: hash, ledger: 6_600_000 }
  }),
  readOnChainEscrow: vi.fn(async (contractId: string) => {
    const escrow = chain.get(contractId)
    return {
      dispute: {
        isDisputed: escrow?.isDisputed ?? false,
        resolved: escrow?.resolved ?? false,
      },
      released: false,
    }
  }),
}
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => tw),
}))

let platform: Keypair
let resolver: Keypair
let wallets: PlatformAddresses

/** What Trustless Work builds: one contract call by `source`, valid for 5 minutes. */
function built(
  source: string,
  contractId: string,
  fn: string,
  args: xdr.ScVal[]
): string {
  sequence += 1
  return new TransactionBuilder(new Account(source, String(sequence)), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: fn,
        args,
      })
    )
    .setTimebounds(0, Math.floor(Date.now() / 1000) + 300)
    .build()
    .toXDR()
}

/**
 * Under the order's lock (`storeBuilt`'s `assertAllowed`): a platform step is built once per
 * settlement. This re-check is what #77 must keep: without it, a run that read the chain before
 * the other's dispute landed would build and send a second one.
 */
function once(action: EscrowAction) {
  return async (
    order: { id: string; settlementIntentAt: Date | null },
    tx: Prisma.TransactionClient
  ) => {
    const done = await tx.escrowTransaction.findFirst({
      where: {
        orderId: order.id,
        action,
        signerRole: "PLATFORM",
        status: { in: ["SUBMITTED", "CONFIRMED"] },
      },
      select: { id: true },
    })
    if (done) throw new Error(`${action} already sent`)
  }
}

/** The stand-in driver: one settlement step of a cancelled order (see the file's comment). */
async function settle(
  orderId: string,
  { requestId }: { requestId: string; now: Date }
): Promise<LimitOutcome> {
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { escrow: true, escrowTransactions: true },
  })
  const rows = order.escrowTransactions
  const submitted = rows.find(({ status }) => status === "SUBMITTED")
  if (submitted) {
    await confirmEscrowTransaction(submitted.id, { requestId })
    return "waiting"
  }
  const resolve = rows.find(
    ({ action, status }) =>
      action === "RESOLVE_DISPUTE" && status === "CONFIRMED"
  )
  const contractId = order.escrow?.contractId ?? ""
  const onChain = chain.get(contractId)
  const facts = {
    state: order.state,
    isHeld: order.holdAt !== null,
    hasSubmitted: false,
    hasLiveDepositBuild: false,
    hasConfirmedResolve: resolve !== undefined,
    chain: onChain
      ? ({
          balance: onChain.balance,
          isDisputed: onChain.isDisputed,
          isResolved: onChain.resolved,
          isReleased: false,
          isPartyDisputeBeforeIntent: false,
        } satisfies SettlementChain)
      : null,
  }
  const step = nextSettlementStep(facts)
  if (step === "move" && resolve) {
    const outcome = await applyStepEffect(resolve.id, { requestId })
    return outcome === "applied" ? "settled" : "waiting"
  }
  if (step !== "dispute" && step !== "resolve") return "waiting"

  const isDispute = step === "dispute"
  const signer = isDispute ? wallets.platform : wallets.settlementResolver
  const { unsignedXdr } = isDispute
    ? await tw.buildDispute({
        contractId,
        signer,
        reason: disputeReason("CANCELLATION", orderId),
      })
    : await tw.buildResolveDispute({
        contractId,
        disputeResolver: signer,
        distributions: [{ address: order.sellerAddress, amount: BALANCE }],
      })
  const action = isDispute ? "DISPUTE" : "RESOLVE_DISPUTE"
  const { transaction, isNew } = await storeBuilt(
    orderId,
    {
      action,
      unsignedXdr,
      signer: { role: "platform", userId: null, address: signer },
      contractId,
      escrowId: order.escrow?.id,
    },
    { requestId, assertAllowed: once(action) }
  )
  if (!isNew) return "waiting"
  await platformSubmit(transaction.id, {
    requestId,
    // The intent stays set until the move; a final order takes no more steps.
    assertOrder: (current) => {
      if (current.closedAt !== null) throw new Error("Already settled")
    },
    isExpected: isDispute
      ? orderDispute("CANCELLATION")
      : orderResolveToSeller(BALANCE),
  })
  return isDispute ? "decided" : "waiting"
}

async function cancelledInCustody(): Promise<string> {
  const buyer = Keypair.random().publicKey()
  const order = await createOrder({
    sellerAddress: Keypair.random().publicKey(),
    buyerAddress: buyer,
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
  chain.set(contractId, {
    isDisputed: false,
    resolved: false,
    balance: BALANCE,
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
  platform = Keypair.random()
  resolver = Keypair.random()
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
  // The network: what was sent has landed; its credits are E1's resolve, to this order's parties.
  vi.mocked(findTransaction).mockImplementation(async (hash: string) => ({
    source: "rpc",
    status: landed.has(hash) ? "SUCCESS" : "NOT_FOUND",
    ledger: landed.has(hash) ? 6_600_000 : null,
    closedAt: landed.has(hash) ? new Date() : null,
    latestLedgerCloseTime: new Date(Date.now() - 60_000),
    oldestLedgerCloseTime: new Date(Date.now() - 24 * 3600_000),
  }))
  vi.mocked(readTransactionEffects).mockImplementation(async (hash: string) => {
    const row = await db.escrowTransaction.findFirstOrThrow({
      where: { txHash: hash },
      include: { order: true },
    })
    const credit = (account: string, amount: string, index: number) => ({
      type: "account_credited",
      paging_token: `${hash}-${index}`,
      account,
      amount,
      asset_type: "credit_alphanum4",
      asset_code: row.order.assetCode,
      asset_issuer: row.order.assetIssuer,
      created_at: new Date(),
    })
    return [
      credit(TRUSTLESS_WORK_FEE_ADDRESS, "0.0037320", 1),
      credit(wallets.platform, "0.0124402", 2),
      credit(row.order.sellerAddress, "1.2278484", 3),
    ] as unknown as Awaited<ReturnType<typeof readTransactionEffects>>
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  chain.clear()
  landed.clear()
  for (const mock of Object.values(tw)) mock.mockClear()
})

describe("T009: two scheduler runs at once (FR-037)", () => {
  it("each cancelled order gets one DISPUTE, one RESOLVE_DISPUTE and one transition; the money rows once", async () => {
    const orders = await Promise.all(
      Array.from({ length: 3 }, () => cancelledInCustody())
    )
    const operations: TickOperations = {
      ...realOperations,
      process: async () => "confirmed",
      reconcile: async () => "confirmed",
      returnExcess: async () => "none",
      hasExcessSigner: () => false,
      dueLimits: async (_now, { take }) => ({
        due: (
          await db.order.findMany({
            where: { id: { in: orders }, closedAt: null },
            select: { id: true },
            orderBy: { id: "asc" },
          })
        )
          .map(({ id }) => id)
          .slice(0, take),
        needKeys: 0,
      }),
      advanceLimit: settle,
      hasSettlementKeys: () => true,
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
    expect(tw.sendTransaction).toHaveBeenCalledTimes(2 * orders.length)
    expect(
      [...landed.values()].filter(({ fn }) => fn === "dispute_escrow")
    ).toHaveLength(orders.length)
  })
  it("a run that read the chain before the other's dispute landed sends no second one (the re-check under the lock)", async () => {
    const orderId = await cancelledInCustody()
    const build = tw.buildDispute.getMockImplementation()
    let open = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    // Run B reads the chain (not disputed) and waits on its build, as a real build takes seconds.
    tw.buildDispute.mockImplementationOnce(async (args) => {
      await gate
      return build!(args)
    })
    const options = { requestId: "t009-race", now: new Date() }
    const late = settle(orderId, options).catch((error: unknown) => error)
    await vi.waitFor(() => expect(tw.buildDispute).toHaveBeenCalledTimes(1))

    // Run A sends its dispute, and it is confirmed, meanwhile.
    expect(await settle(orderId, options)).toBe("decided")
    expect(await settle(orderId, options)).toBe("waiting")
    open()

    expect(await late).toBeInstanceOf(Error)
    const disputes = await db.escrowTransaction.findMany({
      where: { orderId, action: "DISPUTE" },
    })
    expect(disputes.map(({ status }) => status)).toEqual(["CONFIRMED"])
    expect(tw.sendTransaction).toHaveBeenCalledTimes(1)
  })
})

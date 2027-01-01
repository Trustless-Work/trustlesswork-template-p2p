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
import type { Order } from "@/generated/prisma/client"
import type { ActorRole } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction } from "@/lib/stellar-network"
import { readBuiltXdr } from "@/lib/stellar-transaction"
import type { DecimalAmount } from "@/types"

import {
  hasSettlementKeys,
  hasSettlementResolverKey,
  orderDispute,
  orderResolveToSeller,
  platformSubmit,
} from "./platform-signer"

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
const tw = { sendTransaction: vi.fn() }
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => tw),
}))

const OPTIONS = { requestId: "platform-signer-test" }
const STROOPS = BigInt(12_440_206)
const BALANCE = "1.2440206" as DecimalAmount
const hash = () => randomBytes(32).toString("hex")

let platform: Keypair
let resolver: Keypair
let wallets: PlatformAddresses
let contractId: string
let order: Order
let sequence = 9000
let lines: string[]

const scAddress = (address: string) => new Address(address).toScVal()

/** What Trustless Work builds: one contract call by `source`, valid for 5 minutes. */
function built(source: string, fn: string, args: xdr.ScVal[]): string {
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

function disputeXdr({
  source = platform.publicKey(),
  signer = undefined as string | undefined,
  reason = `CANCELLATION ${order.id}`,
  fn = "dispute_escrow",
} = {}): string {
  return built(source, fn, [
    scAddress(signer ?? source),
    nativeToScVal(reason, { type: "string" }),
  ])
}

function resolveXdr({
  to = order.sellerAddress,
  stroops = STROOPS,
  feeAddress = TRUSTLESS_WORK_FEE_ADDRESS,
  extra = null as string | null,
} = {}): string {
  const entry = (address: string, amount: bigint) =>
    new xdr.ScMapEntry({
      key: scAddress(address),
      val: nativeToScVal(amount, { type: "i128" }),
    })
  return built(resolver.publicKey(), "resolve_dispute", [
    scAddress(resolver.publicKey()),
    scAddress(feeAddress),
    xdr.ScVal.scvMap([
      entry(to, stroops),
      ...(extra ? [entry(extra, BigInt(1))] : []),
    ]),
  ])
}

/** A `BUILT` row of the order, as `storeBuilt` stores it. */
async function row(
  unsignedXdr: string,
  { action = "DISPUTE", role = "PLATFORM" as ActorRole } = {}
) {
  const read = readBuiltXdr(unsignedXdr)
  if (!read) throw new Error("Not a build")
  return createEscrowTransaction(order, {
    action: action as "DISPUTE" | "RESOLVE_DISPUTE",
    status: "BUILT",
    signerRole: role,
    signerAddress: read.source,
    requestedById: null,
    txHash: read.txHash,
    unsignedXdr,
    expiresAt: read.expiresAt,
  })
}

const alerts = () =>
  db.auditLog.count({
    where: { action: "INTEGRITY_ALERT", entityId: order.id },
  })
const statusOf = async (id: string) =>
  (await db.escrowTransaction.findUniqueOrThrow({ where: { id } })).status

beforeEach(async () => {
  lines = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line) => {
      lines.push(String(line))
    })
  }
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
  contractId = StrKey.encodeContract(randomBytes(32))
  order = await createOrder({
    sellerAddress: Keypair.random().publicKey(),
    buyerAddress: Keypair.random().publicKey(),
    state: "IN_CUSTODY",
    settlementIntent: "BUYER_CANCELLATION",
    settlementIntentAt: new Date(),
  })
  await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: hash(),
    },
  })
  vi.mocked(findTransaction).mockResolvedValue({
    source: "rpc",
    status: "NOT_FOUND",
    ledger: null,
    closedAt: null,
    latestLedgerCloseTime: new Date(Date.now() - 60_000),
    oldestLedgerCloseTime: new Date(Date.now() - 24 * 3600_000),
  } as Awaited<ReturnType<typeof findTransaction>>)
  tw.sendTransaction.mockResolvedValue({
    result: "submitted",
    txHash: "x",
    ledger: 6_600_000,
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  tw.sendTransaction.mockReset()
  vi.mocked(findTransaction).mockReset()
})

function submit(txId: string, isExpected = orderDispute("CANCELLATION")) {
  return platformSubmit(txId, {
    ...OPTIONS,
    isExpected,
    assertOrder: () => undefined,
  })
}

describe("platformSubmit: what the platform keys sign (FR-014, FR-039)", () => {
  it("signs the platform wallet's dispute with its key and sends it through the write-ahead claim", async () => {
    const dispute = await row(disputeXdr())

    const result = await submit(dispute.id)

    expect(result).toMatchObject({ outcome: "sent" })
    expect(await statusOf(dispute.id)).toBe("SUBMITTED")
    const [[signedXdr]] = tw.sendTransaction.mock.calls as [[string]]
    const envelope = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET)
    expect(envelope.hash().toString("hex")).toBe(dispute.txHash)
    expect(
      platform.verify(envelope.hash(), envelope.signatures[0].signature())
    ).toBe(true)
  })

  it("signs the resolver's resolve of the balance to the order's seller", async () => {
    const resolve = await row(resolveXdr(), { action: "RESOLVE_DISPUTE" })

    expect(
      await submit(resolve.id, orderResolveToSeller(BALANCE))
    ).toMatchObject({ outcome: "sent" })
    const [[signedXdr]] = tw.sendTransaction.mock.calls as [[string]]
    const envelope = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET)
    expect(
      resolver.verify(envelope.hash(), envelope.signatures[0].signature())
    ).toBe(true)
  })

  it("NOT_PLATFORM: a party's row is never signed by the server", async () => {
    const party = await row(disputeXdr(), { role: "BUYER" })

    expect(await submit(party.id)).toEqual({
      outcome: "refused",
      reason: "NOT_PLATFORM",
    })
    expect(tw.sendTransaction).not.toHaveBeenCalled()
    expect(await statusOf(party.id)).toBe("BUILT")
  })

  it("NO_KEY: a platform row whose signer is no configured key", async () => {
    const stranger = Keypair.random().publicKey()
    const unknown = await row(disputeXdr({ source: stranger }))

    expect(await submit(unknown.id)).toEqual({
      outcome: "refused",
      reason: "NO_KEY",
    })
    expect(tw.sendTransaction).not.toHaveBeenCalled()
  })

  it("NO_KEY: the platform wallet's row once its key is removed", async () => {
    keys.platform = undefined
    const dispute = await row(disputeXdr())

    expect(await submit(dispute.id)).toMatchObject({ reason: "NO_KEY" })
  })

  it.each([
    ["another reason", () => disputeXdr({ reason: "CANCELLATION other" })],
    [
      "the confirmation timeout's reason",
      () => disputeXdr({ reason: `CONFIRMATION_TIMEOUT ${order.id}` }),
    ],
    ["another function", () => disputeXdr({ fn: "release_funds" })],
    [
      "another signer argument",
      () => disputeXdr({ signer: Keypair.random().publicKey() }),
    ],
  ])(
    "UNEXPECTED_CALL for a dispute with %s: never signed, one alert",
    async (_, xdrOf) => {
      const dispute = await row(xdrOf())

      expect(await submit(dispute.id)).toEqual({
        outcome: "refused",
        reason: "UNEXPECTED_CALL",
      })
      expect(tw.sendTransaction).not.toHaveBeenCalled()
      expect(await alerts()).toBe(1)
    }
  )

  it.each([
    ["another address", () => resolveXdr({ to: Keypair.random().publicKey() })],
    ["another amount", () => resolveXdr({ stroops: STROOPS - BigInt(1) })],
    [
      "another fee address",
      () => resolveXdr({ feeAddress: Keypair.random().publicKey() }),
    ],
    [
      "a second entry",
      () => resolveXdr({ extra: Keypair.random().publicKey() }),
    ],
  ])(
    "UNEXPECTED_CALL for a resolve with %s: never signed",
    async (_, xdrOf) => {
      const resolve = await row(xdrOf(), { action: "RESOLVE_DISPUTE" })

      expect(
        await submit(resolve.id, orderResolveToSeller(BALANCE))
      ).toMatchObject({ reason: "UNEXPECTED_CALL" })
      expect(tw.sendTransaction).not.toHaveBeenCalled()
    }
  )

  it("only the order's seller as the database holds it: a build that pays its buyer is refused", async () => {
    // `orderResolveToSeller` takes only the amount: the seller is the order row's (frozen, BR-07).
    const resolve = await row(resolveXdr({ to: order.buyerAddress }), {
      action: "RESOLVE_DISPUTE",
    })

    expect(
      await submit(resolve.id, orderResolveToSeller(BALANCE))
    ).toMatchObject({ reason: "UNEXPECTED_CALL" })
  })

  it("the escrow comes from the order: a dispute of another order's contract is refused", async () => {
    await db.escrow.update({
      where: { orderId: order.id },
      data: { contractId: StrKey.encodeContract(randomBytes(32)) },
    })
    const dispute = await row(disputeXdr())

    expect(await submit(dispute.id)).toMatchObject({
      reason: "UNEXPECTED_CALL",
    })
  })

  it("the keys never reach a log line, whatever the outcome", async () => {
    const sent = await row(disputeXdr())
    await submit(sent.id)
    const wrong = await row(disputeXdr({ reason: "x" }))
    await submit(wrong.id)
    keys.platform = "SBADKEY"
    const broken = await row(disputeXdr())
    await submit(broken.id)

    expect(lines.length).toBeGreaterThan(0)
    for (const secret of [platform.secret(), resolver.secret(), "SBADKEY"]) {
      expect(lines.some((line) => line.includes(secret))).toBe(false)
    }
  })
})

describe("hasSettlementKeys (FR-029)", () => {
  it("is true only when both keys parse", () => {
    expect(hasSettlementKeys()).toBe(true)

    keys.platform = undefined
    expect(hasSettlementKeys()).toBe(false)
    expect(hasSettlementResolverKey()).toBe(true)

    keys.platform = platform.secret()
    keys.resolver = undefined
    expect(hasSettlementKeys()).toBe(false)

    keys.resolver = "SNOTAKEY"
    expect(hasSettlementKeys()).toBe(false)
  })
})

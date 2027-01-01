import { randomBytes } from "node:crypto"

import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as confirmRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/confirm/route"
import { POST as submitRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/submit/route"
import type { MovementKind } from "@/domain/money-movements"
import type { Escrow, Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import type { NetworkSighting } from "@/lib/stellar-transaction"
import { EscrowServiceError } from "@/lib/trustless-work/errors"

import { confirmEscrowTransaction } from "./escrow-transactions"
import { returnExcess } from "./excess"
import { platformSubmit } from "./platform-signer"
import { reconcileOrder } from "./reconciliation"

const keys = vi.hoisted(() => ({ resolver: undefined as string | undefined }))

vi.mock("@/lib/env/server-env-schema", async (original) => {
  const real = await original<typeof import("@/lib/env/server-env-schema")>()
  return {
    ...real,
    serverEnvSchema: new Proxy(real.serverEnvSchema, {
      get: (target, name, receiver) =>
        name === "SETTLEMENT_RESOLVER_SECRET_KEY"
          ? keys.resolver
          : Reflect.get(target, name, receiver),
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
const tw = {
  buildWithdrawRemainingFunds: vi.fn(),
  sendTransaction: vi.fn(),
  readEscrow: vi.fn(),
  readOnChainEscrow: vi.fn(),
  readOnChainBalance: vi.fn(),
  readEscrowDeposits: vi.fn(),
  readEscrowEvents: vi.fn(),
}
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => tw),
}))

const L = 6_600_000
const PROTOCOL = "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF"
const OPTIONS = { requestId: "excess-test" }
const HOUR = 3600_000
const DAY = 24 * HOUR
const hash = () => randomBytes(32).toString("hex")

let resolver: Keypair
let seller: { keypair: Keypair; userId: string; token: string }
let buyer: { keypair: Keypair; userId: string; token: string }
let wallets: PlatformAddresses
let usdc: string
let contractId: string
let order: Order
let escrow: Escrow
let balance: string
let sequence = 5000
let lines: string[]

async function person() {
  const keypair = Keypair.random()
  const { session, token } = await createSession(keypair.publicKey())
  return { keypair, userId: session.userId, token }
}

/** What Trustless Work builds for a withdraw: one call, by the resolver, valid for 5 minutes. */
function built({
  to = seller.keypair.publicKey(),
  stroops = BigInt(500_000),
  source = resolver.publicKey(),
  fn = "withdraw_remaining_funds",
  maxTime = Math.floor(Date.now() / 1000) + 300,
} = {}): string {
  sequence += 1
  return new TransactionBuilder(new Account(source, String(sequence)), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: fn,
        args: [
          new Address(resolver.publicKey()).toScVal(),
          new Address(PROTOCOL).toScVal(),
          xdr.ScVal.scvMap([
            new xdr.ScMapEntry({
              key: new Address(to).toScVal(),
              val: nativeToScVal(stroops, { type: "i128" }),
            }),
          ]),
        ],
      })
    )
    .setTimebounds(0, maxTime)
    .build()
    .toXDR()
}

function sighting(overrides: Partial<NetworkSighting> = {}): NetworkSighting {
  return {
    source: "rpc",
    status: "NOT_FOUND",
    ledger: null,
    closedAt: null,
    latestLedgerCloseTime: new Date(Date.now() - 60_000),
    oldestLedgerCloseTime: new Date(Date.now() - 7 * DAY),
    ...overrides,
  } as NetworkSighting
}

/** The Horizon effects of the measured return of 0.05 (TW-FEE-5): seller, protocol, platform. */
function withdrawEffects() {
  const credit = (account: string, amount: string, index: number) => ({
    type: "account_credited",
    paging_token: `2-${index}`,
    account,
    amount,
    asset_type: "credit_alphanum4",
    asset_code: "USDC",
    asset_issuer: order.assetIssuer,
    created_at: new Date(),
  })
  return [
    credit(PROTOCOL, "0.0001500", 1),
    credit(wallets.platform, "0.0005000", 2),
    credit(seller.keypair.publicKey(), "0.0493500", 3),
  ]
}

function onChain({ released = true } = {}) {
  const sellerAddress = seller.keypair.publicKey()
  return {
    contractId,
    engagementId: order.id,
    amount: "1",
    platformFee: 1,
    trustline: { address: usdc },
    roles: {
      approvers: [sellerAddress],
      serviceProviders: [buyer.keypair.publicKey()],
      releaseSigners: [sellerAddress],
      disputeResolvers: [wallets.arbiter, resolver.publicKey()],
      receiver: buyer.keypair.publicKey(),
      platform: wallets.platform,
      admin: wallets.admin,
      observers: [],
    },
    milestones: [
      {
        description: "Buyer pays seller off-chain",
        status: "payment_marked",
        approvals: released
          ? { target: 1, approvalCount: 1, approvedBy: [sellerAddress] }
          : { target: 1, approvalCount: 0, approvedBy: [] },
      },
    ],
    dispute: { isDisputed: false, resolved: false },
    released,
  }
}

const twCalls = () =>
  Object.values(tw).reduce((sum, mock) => sum + mock.mock.calls.length, 0)
const page = (data: unknown[]) => ({ data, hasMore: false, nextCursor: null })
const alerts = () =>
  db.auditLog.findMany({
    where: { action: "INTEGRITY_ALERT", entityId: order.id },
  })
const withdraws = () =>
  db.escrowTransaction.findMany({
    where: { orderId: order.id, action: "WITHDRAW_EXCESS" },
    orderBy: { builtAt: "asc" },
  })
const rows = async () =>
  (
    await db.moneyMovement.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: "asc" },
    })
  ).map(({ kind, amount }) => [kind, amount.toFixed(7)])
const setOrder = (data: Parameters<typeof db.order.update>[0]["data"]) =>
  db.order.update({ where: { id: order.id }, data })

async function money(kind: MovementKind, amount: string, txHash = hash()) {
  await db.moneyMovement.create({
    data: {
      orderId: order.id,
      escrowId: escrow.id,
      kind,
      amount,
      assetCode: order.assetCode,
      assetIssuer: order.assetIssuer,
      fromAddress: kind === "DEPOSIT" ? order.sellerAddress : contractId,
      toAddress: kind === "DEPOSIT" ? contractId : order.buyerAddress,
      txHash,
      ledgerSeq: BigInt(L),
      occurredAt: new Date(),
    },
  })
  return txHash
}

function request(who: { token: string }, body?: unknown) {
  return new NextRequest("http://localhost:3000/api/orders/x", {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      cookie: `p2p_session=${who.token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

let fundHash: string
let lateHash: string

beforeEach(async () => {
  lines = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line) => {
      lines.push(String(line))
    })
  }
  resolver = Keypair.random()
  keys.resolver = resolver.secret()
  seller = await person()
  buyer = await person()
  const issuer = Keypair.random().publicKey()
  usdc = new Asset("USDC", issuer).contractId(Networks.TESTNET)
  contractId = StrKey.encodeContract(randomBytes(32))
  wallets = {
    platform: Keypair.random().publicKey(),
    settlementResolver: resolver.publicKey(),
    admin: Keypair.random().publicKey(),
    arbiter: Keypair.random().publicKey(),
  } as PlatformAddresses
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(
    wallets
  )

  // Completed an hour ago by the seller's confirmed release of 1; 1.05 deposited (0.05 late).
  order = await createOrder({
    sellerId: seller.userId,
    sellerAddress: seller.keypair.publicKey(),
    buyerId: buyer.userId,
    buyerAddress: buyer.keypair.publicKey(),
    assetIssuer: issuer,
    assetAmount: "1",
    state: "COMPLETED",
    version: 4,
    closedAt: new Date(Date.now() - HOUR),
  })
  escrow = await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: hash(),
    },
  })
  const fund = await createEscrowTransaction(order, {
    status: "CONFIRMED",
    escrowId: escrow.id,
    contractId,
    ledgerSeq: BigInt(L),
  })
  const release = await createEscrowTransaction(order, {
    action: "APPROVE_AND_RELEASE",
    status: "CONFIRMED",
    escrowId: escrow.id,
    contractId,
    ledgerSeq: BigInt(L + 2),
    requestedById: seller.userId,
  })
  await db.orderTransition.create({
    data: {
      orderId: order.id,
      sequence: 4,
      fromState: "PAYMENT_MARKED",
      toState: "COMPLETED",
      actorRole: "SELLER",
      actorId: seller.userId,
      reason: "SELLER_CONFIRMATION",
      escrowTransactionId: release.id,
      requestId: "test",
    },
  })
  fundHash = await money("DEPOSIT", "1", fund.txHash)
  lateHash = await money("DEPOSIT", "0.05")
  for (const [kind, amount] of [
    ["PAYOUT_TO_BUYER", "0.987"],
    ["PROTOCOL_FEE", "0.003"],
    ["PLATFORM_FEE", "0.01"],
  ] as const) {
    await money(kind, amount, release.txHash)
  }

  balance = "0.0500000"
  vi.mocked(findTransaction).mockResolvedValue(sighting())
  vi.mocked(readTransactionEffects).mockResolvedValue(withdrawEffects())
  tw.readOnChainBalance.mockImplementation(async () => balance)
  tw.readOnChainEscrow.mockImplementation(async () => onChain())
  tw.buildWithdrawRemainingFunds.mockImplementation(async () => ({
    unsignedXdr: built(),
  }))
  tw.sendTransaction.mockImplementation(async () => ({
    result: "submitted",
    txHash: "x",
    ledger: L + 5,
  }))
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(tw)) mock.mockReset()
  vi.mocked(findTransaction).mockReset()
  vi.mocked(readTransactionEffects).mockReset()
})

/** The sent return lands; its confirmation records the money rows. */
async function landReturn() {
  const [sent] = await withdraws()
  vi.mocked(findTransaction).mockImplementation(async (txHash) =>
    txHash === sent?.txHash
      ? sighting({ status: "SUCCESS", ledger: L + 5, closedAt: new Date() })
      : sighting()
  )
  balance = "0.0000000"
  await confirmEscrowTransaction(String(sent?.id), OPTIONS)
  return sent
}

describe("returnExcess (T024, FR-017–FR-020)", () => {
  it("returns the whole balance to the seller, signed by the resolver, and records it with its fees", async () => {
    expect(await returnExcess(order.id, OPTIONS)).toBe("sent")

    expect(tw.buildWithdrawRemainingFunds).toHaveBeenCalledWith({
      contractId,
      signer: resolver.publicKey(),
      distributions: [{ address: order.sellerAddress, amount: "0.0500000" }],
    })
    const [row] = await withdraws()
    expect(row).toMatchObject({
      status: "SUBMITTED",
      signerRole: "PLATFORM",
      signerAddress: resolver.publicKey(),
      requestedById: null,
    })
    const [[signedXdr]] = tw.sendTransaction.mock.calls as [[string]]
    const envelope = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET)
    expect(envelope.hash().toString("hex")).toBe(row?.txHash)
    expect(
      resolver.verify(envelope.hash(), envelope.signatures[0].signature())
    ).toBe(true)
    expect(twCalls()).toBe(4)

    await landReturn()
    expect((await rows()).slice(-3).sort()).toEqual([
      ["EXCESS_TO_SELLER", "0.0493500"],
      ["PLATFORM_FEE", "0.0005000"],
      ["PROTOCOL_FEE", "0.0001500"],
    ])
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: order.id } })).state
    ).toBe("COMPLETED")
  })

  it("never twice: once returned, the rows show no excess → no Trustless Work call", async () => {
    await returnExcess(order.id, OPTIONS)
    await landReturn()
    tw.readOnChainBalance.mockClear()
    const before = twCalls()

    expect(await returnExcess(order.id, OPTIONS)).toBe("none")
    expect(twCalls()).toBe(before)
    expect(await withdraws()).toHaveLength(1)
  })

  it("a late deposit after a first return is returned too, only its own amount", async () => {
    await returnExcess(order.id, OPTIONS)
    await landReturn()
    await money("DEPOSIT", "0.02")
    balance = "0.0200000"
    tw.buildWithdrawRemainingFunds.mockImplementation(async () => ({
      unsignedXdr: built({ stroops: BigInt(200_000) }),
    }))

    expect(await returnExcess(order.id, OPTIONS)).toBe("sent")
    expect(tw.buildWithdrawRemainingFunds).toHaveBeenLastCalledWith(
      expect.objectContaining({
        distributions: [{ address: order.sellerAddress, amount: "0.0200000" }],
      })
    )
  })

  it.each([
    [
      "no excess in the rows (the 0.05 is returned already)",
      async () => money("EXCESS_TO_SELLER", "0.05"),
    ],
    [
      "an excess of 0.0099999 left in the rows",
      async () => money("EXCESS_TO_SELLER", "0.0400001"),
    ],
    [
      "a held order",
      async () => setOrder({ holdAt: new Date(), holdCode: "MONEY_MISMATCH" }),
    ],
    [
      "an order still PAYMENT_MARKED",
      async () => setOrder({ state: "PAYMENT_MARKED", closedAt: null }),
    ],
    [
      "a COMPLETED order whose release is not confirmed",
      async () =>
        db.escrowTransaction.updateMany({
          where: { orderId: order.id, action: "APPROVE_AND_RELEASE" },
          data: { status: "SUBMITTED", submittedAt: new Date() },
        }),
    ],
    [
      "a CANCELLED order closed 7 days and 1 ms ago",
      async () =>
        setOrder({
          state: "CANCELLED",
          closedAt: new Date(Date.now() - 7 * DAY - 1),
        }),
    ],
    [
      "closed 7 days and 1 ms ago",
      async () => setOrder({ closedAt: new Date(Date.now() - 7 * DAY - 1) }),
    ],
  ])("%s → no return and no Trustless Work call", async (_, arrange) => {
    await arrange()

    expect(await returnExcess(order.id, OPTIONS)).toBe("none")
    expect(twCalls()).toBe(0)
  })

  it("exactly 0.01, closed exactly 7 days ago → returned (both boundaries are inside)", async () => {
    const now = new Date()
    await setOrder({ closedAt: new Date(now.getTime() - 7 * DAY) })
    await money("EXCESS_TO_SELLER", "0.04")
    balance = "0.0100000"
    tw.buildWithdrawRemainingFunds.mockImplementation(async () => ({
      unsignedXdr: built({ stroops: BigInt(100_000) }),
    }))

    expect(await returnExcess(order.id, { ...OPTIONS, now })).toBe("sent")
  })

  it("an open transaction of the order → waits, no call", async () => {
    await createEscrowTransaction(order, {
      action: "WITHDRAW_EXCESS",
      status: "SUBMITTED",
      signerRole: "PLATFORM",
      signerAddress: resolver.publicKey(),
      submittedAt: new Date(),
    })

    expect(await returnExcess(order.id, OPTIONS)).toBe("waiting")
    expect(twCalls()).toBe(0)
  })

  it("a chain balance below the minimum → 1 call, nothing built", async () => {
    balance = "0.0099999"

    expect(await returnExcess(order.id, OPTIONS)).toBe("none")
    expect(twCalls()).toBe(1)
  })

  it("never before the chain reads released by the seller", async () => {
    tw.readOnChainEscrow.mockImplementation(async () =>
      onChain({ released: false })
    )

    expect(await returnExcess(order.id, OPTIONS)).toBe("waiting")
    expect(tw.buildWithdrawRemainingFunds).not.toHaveBeenCalled()
  })

  it.each([
    ["another address", { to: Keypair.random().publicKey() }],
    ["another amount", { stroops: BigInt(499_999) }],
    ["another function", { fn: "resolve_dispute" }],
  ])(
    "a build paying %s is never signed: refused and alerted once",
    async (_, change) => {
      tw.buildWithdrawRemainingFunds.mockImplementation(async () => ({
        unsignedXdr: built(change),
      }))

      expect(await returnExcess(order.id, OPTIONS)).toBe("failed")
      expect(tw.sendTransaction).not.toHaveBeenCalled()
      expect(await alerts()).toMatchObject([
        {
          errorCode: "MONEY_MISMATCH",
          metadata: expect.objectContaining({ hold: false }),
        },
      ])
      expect(
        (await db.order.findUniqueOrThrow({ where: { id: order.id } })).holdAt
      ).toBeNull()

      // Next run: the unsigned row waits for the network to end it; then one more try, no new alert.
      expect(await returnExcess(order.id, OPTIONS)).toBe("waiting")
      await db.escrowTransaction.updateMany({
        where: { orderId: order.id, action: "WITHDRAW_EXCESS" },
        data: { status: "EXPIRED" },
      })
      expect(await returnExcess(order.id, OPTIONS)).toBe("failed")
      expect(await alerts()).toHaveLength(1)
    }
  )

  it("a failure is retried on the next run (FR-020)", async () => {
    tw.buildWithdrawRemainingFunds.mockRejectedValueOnce(
      new EscrowServiceError({
        kind: "unavailable",
        operation: "buildWithdrawRemainingFunds",
        status: 503,
        code: "STELLAR_SIMULATION_FAILED",
      })
    )

    expect(await returnExcess(order.id, OPTIONS)).toBe("failed")
    expect(await withdraws()).toHaveLength(0)
    expect(await returnExcess(order.id, OPTIONS)).toBe("sent")
  })

  it("two runs at once → one return sent", async () => {
    const results = await Promise.all([
      returnExcess(order.id, OPTIONS),
      returnExcess(order.id, OPTIONS),
    ])

    expect(results.filter((result) => result === "sent")).toHaveLength(1)
    expect(tw.sendTransaction).toHaveBeenCalledTimes(1)
    expect(await withdraws()).toHaveLength(1)
  })

  it("a crash between claim and send: only the network ends it, then a new return", async () => {
    await createEscrowTransaction(order, {
      action: "WITHDRAW_EXCESS",
      status: "SUBMITTED",
      signerRole: "PLATFORM",
      signerAddress: resolver.publicKey(),
      submittedAt: new Date(Date.now() - 10 * 60_000),
      expiresAt: new Date(Date.now() - 5 * 60_000),
    })
    expect(await returnExcess(order.id, OPTIONS)).toBe("waiting")

    // The network has passed its time bound and never saw it.
    vi.mocked(findTransaction).mockResolvedValue(
      sighting({ latestLedgerCloseTime: new Date(Date.now() + HOUR) })
    )
    const [lost] = await withdraws()
    expect(
      (await confirmEscrowTransaction(String(lost?.id), OPTIONS)).status
    ).toBe("EXPIRED")
    vi.mocked(findTransaction).mockResolvedValue(sighting())

    expect(await returnExcess(order.id, OPTIONS)).toBe("sent")
    expect((await withdraws()).map(({ status }) => status)).toEqual([
      "EXPIRED",
      "SUBMITTED",
    ])
  })

  it("without the resolver key: no call, the app goes on", async () => {
    keys.resolver = undefined

    expect(await returnExcess(order.id, OPTIONS)).toBe("unavailable")
    expect(twCalls()).toBe(0)
  })

  it("T7: the landed return read as an event is the order's own: no alert, no hold, and the balance check holds", async () => {
    await returnExcess(order.id, OPTIONS)
    const sent = await landReturn()
    tw.readEscrowEvents.mockResolvedValue(
      page([
        {
          kind: "tw_withdraw",
          actor: null,
          ledgerSeq: L + 5,
          txHash: sent?.txHash,
          ledgerClosedAt: new Date().toISOString(),
          payload: {
            disputeResolver: resolver.publicKey(),
            distributions: [
              { address: order.sellerAddress, amount: "0.0493500" },
            ],
          },
        },
      ])
    )
    tw.readEscrowDeposits.mockResolvedValue(
      page(
        [
          [fundHash, "1"],
          [lateHash, "0.05"],
        ].map(([txHash, amount]) => ({
          fromAddress: order.sellerAddress,
          amount,
          txHash,
          ledgerSeq: L,
          ledgerClosedAt: new Date().toISOString(),
          assetInfo: { contractId: usdc },
        }))
      )
    )

    expect(await reconcileOrder(order.id, OPTIONS)).toEqual({
      complete: true,
      pending: [],
    })
    expect(tw.readOnChainBalance).toHaveBeenCalled()
    expect(await alerts()).toHaveLength(0)
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: order.id } })).holdAt
    ).toBeNull()
  })
})

describe("platformSubmit (T023, FR-032)", () => {
  async function platformRow(
    overrides: Parameters<typeof createEscrowTransaction>[1] = {}
  ) {
    const unsignedXdr = built()
    const envelope = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET)
    return createEscrowTransaction(order, {
      action: "WITHDRAW_EXCESS",
      signerRole: "PLATFORM",
      signerAddress: resolver.publicKey(),
      txHash: envelope.hash().toString("hex"),
      unsignedXdr,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      ...overrides,
    })
  }
  const submitting = (txId: string) =>
    platformSubmit(txId, {
      ...OPTIONS,
      isExpected: () => true,
      assertOrder: () => {},
    })

  it("refuses a party's row: the server never signs for a party", async () => {
    const row = await platformRow({
      signerRole: "SELLER",
      signerAddress: order.sellerAddress,
    })

    expect(await submitting(row.id)).toEqual({
      outcome: "refused",
      reason: "NOT_PLATFORM",
    })
    expect(tw.sendTransaction).not.toHaveBeenCalled()
  })

  it("one SUBMITTED per order: a second send of the row, or with another in flight, is refused", async () => {
    const row = await platformRow()
    const [first, second] = await Promise.all([
      submitting(row.id),
      submitting(row.id),
    ])
    expect([first.outcome, second.outcome].sort()).toEqual(["refused", "sent"])
    expect(tw.sendTransaction).toHaveBeenCalledTimes(1)

    const other = await platformRow()
    expect(await submitting(other.id)).toEqual({
      outcome: "refused",
      reason: "TRANSACTION_IN_FLIGHT",
    })
  })

  it.each([
    [
      "no key matches its signer",
      async () => {
        keys.resolver = Keypair.random().secret()
      },
      "NO_KEY",
    ],
    [
      "no key at all",
      async () => {
        keys.resolver = undefined
      },
      "NO_KEY",
    ],
    [
      "a held order",
      async () => setOrder({ holdAt: new Date(), holdCode: "MONEY_MISMATCH" }),
      "ORDER_ON_HOLD",
    ],
  ])("refuses with %s", async (_, arrange, reason) => {
    const row = await platformRow()
    await arrange()

    expect(await submitting(row.id)).toEqual({ outcome: "refused", reason })
    expect(tw.sendTransaction).not.toHaveBeenCalled()
  })

  it("refuses an expired build", async () => {
    const row = await platformRow({ expiresAt: new Date(Date.now() - 1) })

    expect(await submitting(row.id)).toEqual({
      outcome: "refused",
      reason: "EXPIRED",
    })
  })

  it("the key is never in a log line, an error or a result, also when the send fails", async () => {
    const row = await platformRow()
    tw.sendTransaction.mockRejectedValue(
      new EscrowServiceError({
        kind: "rejected",
        operation: "sendTransaction",
        status: 422,
        code: "STELLAR_TX_BAD_AUTH",
      })
    )

    const result = await submitting(row.id)
    keys.resolver = "SBROKEN"
    const broken = await submitting((await platformRow()).id)

    const everything = [
      ...lines,
      JSON.stringify(result),
      JSON.stringify(broken),
    ].join("\n")
    expect(everything).not.toContain(resolver.secret())
    expect(everything).not.toContain("SBROKEN")
    expect(broken).toEqual({ outcome: "refused", reason: "NO_KEY" })
  })

  it("T3: a party cannot submit or confirm their way into the platform's row", async () => {
    const row = await platformRow()
    const signedBy = (keypair: Keypair) => {
      const envelope = TransactionBuilder.fromXDR(
        String(row.unsignedXdr),
        Networks.TESTNET
      )
      envelope.sign(keypair)
      return envelope.toXDR()
    }
    const params = { params: Promise.resolve({ id: order.id, txId: row.id }) }

    const own = await submitRoute(
      request(seller, { signedXdr: signedBy(seller.keypair) }),
      params
    )
    expect(own.status).toBe(409)
    // Even holding a copy the resolver signed, a party is not its signer.
    const copied = await submitRoute(
      request(buyer, { signedXdr: signedBy(resolver) }),
      params
    )
    expect(copied.status).toBe(403)
    const confirmed = await confirmRoute(request(seller), params)
    expect(confirmed.status).toBe(200)

    expect(tw.sendTransaction).not.toHaveBeenCalled()
    expect((await withdraws()).map(({ status }) => status)).toEqual(["BUILT"])
  })
})

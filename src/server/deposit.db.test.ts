import { randomBytes } from "node:crypto"

import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  GET as depositGet,
  POST as depositPost,
} from "@/app/api/orders/[id]/deposit/route"
import { POST as confirmRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/confirm/route"
import { POST as submitRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/submit/route"
import { GET as orderGet } from "@/app/api/orders/[id]/route"
import type { DeployedEscrow, EscrowConfig } from "@/domain/escrow-config"
import type { Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { HttpError } from "@/lib/http"
import { findTransaction, readWallet } from "@/lib/stellar-network"
import type { NetworkSighting } from "@/lib/stellar-transaction"
import { EscrowServiceError } from "@/lib/trustless-work/errors"
import type { StellarAccountAddress } from "@/types"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
}))
const tw = {
  buildDeploy: vi.fn(),
  buildFund: vi.fn(),
  sendTransaction: vi.fn(),
  readOnChainEscrow: vi.fn(),
}
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => tw),
}))

interface Person {
  keypair: Keypair
  userId: string
  token: string
}

const READY = {
  exists: true,
  xlm: "100.0000000",
  hasTrustline: true,
  assetBalance: "60.0000000",
}

let seller: Person
let buyer: Person
let issuer: string
let wallets: PlatformAddresses
let order: Order
let sequence = 100
/** Unique per test: `Escrow.contractId` is unique. */
let CONTRACT: string

const address = () => Keypair.random().publicKey() as StellarAccountAddress

async function person(): Promise<Person> {
  const keypair = Keypair.random()
  const { session, token } = await createSession(keypair.publicKey())
  return { keypair, userId: session.userId, token }
}

/** A real transaction of the seller, valid for 5 minutes unless said otherwise. */
function unsigned(maxTime = Math.floor(Date.now() / 1000) + 300): string {
  sequence += 1
  return new TransactionBuilder(
    new Account(seller.keypair.publicKey(), String(sequence)),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }
  )
    .addOperation(Operation.bumpSequence({ bumpTo: "0" }))
    .setTimebounds(0, maxTime)
    .build()
    .toXDR()
}

function signed(xdr: string): string {
  const transaction = TransactionBuilder.fromXDR(xdr, Networks.TESTNET)
  transaction.sign(seller.keypair)
  return transaction.toXDR()
}

const built = (xdr = unsigned()) => ({
  unsignedXdr: xdr,
  txHash: "ignored: the hash is read from the XDR",
})

function request(
  who: Person | null,
  method = "POST",
  body?: unknown,
  origin = "http://localhost:3000"
) {
  return new NextRequest("http://localhost:3000/api/orders/x", {
    method,
    headers: { origin, ...(who && { cookie: `p2p_session=${who.token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const params = (id = order.id) => ({ params: Promise.resolve({ id }) })
const at = (txId: string) => ({
  params: Promise.resolve({ id: order.id, txId }),
})
const prepare = (who: Person | null = seller, origin?: string) =>
  depositPost(request(who, "POST", undefined, origin), params())
const status = (who: Person = seller) =>
  depositGet(request(who, "GET"), params())
const submit = (txId: string, unsignedXdr: string) =>
  submitRoute(
    request(seller, "POST", { signedXdr: signed(unsignedXdr) }),
    at(txId)
  )
const confirm = (txId: string) => confirmRoute(request(buyer), at(txId))

async function answer(response: Response, expected: number) {
  const body = (await response.json()) as Record<string, unknown>
  expect({ status: response.status, body }).toMatchObject({ status: expected })
  return body
}

function sighting(
  overrides: Partial<NetworkSighting & { source: "rpc" }> = {}
): NetworkSighting {
  return {
    source: "rpc",
    status: "NOT_FOUND",
    ledger: null,
    closedAt: null,
    latestLedgerCloseTime: new Date(Date.now() - 60_000),
    oldestLedgerCloseTime: new Date(Date.now() - 7 * 24 * 3600_000),
    ...overrides,
  }
}
const landed = () =>
  sighting({ status: "SUCCESS", ledger: 6416164, closedAt: new Date() })
const pastExpiry = () =>
  sighting({ latestLedgerCloseTime: new Date(Date.now() + 3600_000) })

/** What escrow-integration §3 says for the order of these tests. */
function expectedConfig(): EscrowConfig {
  const sellerAddress = seller.keypair.publicKey()
  const buyerAddress = buyer.keypair.publicKey()
  return {
    signer: sellerAddress,
    engagementId: order.id,
    title: `P2P order ${order.id}`,
    description: "50 USDC, protocol fee 0.3 %, platform fee 1 %",
    amount: "50" as EscrowConfig["amount"],
    platformFee: "1",
    trustline: {
      contractId: new Asset("USDC", issuer).contractId(Networks.TESTNET),
      symbol: "USDC",
    },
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
        approvalsTarget: 1,
      },
    ],
  }
}

/** The contract as `readOnChainEscrow` answers it for this order. */
function onChain(
  change: Partial<DeployedEscrow> = {}
): DeployedEscrow & { contractId: string } {
  const config = expectedConfig()
  return {
    contractId: CONTRACT,
    engagementId: order.id,
    amount: "50.0000000" as DeployedEscrow["amount"],
    platformFee: 1,
    milestones: [
      { description: "Buyer pays seller off-chain", approvals: { target: 1 } },
    ],
    trustline: { address: config.trustline.contractId },
    roles: config.roles,
    ...change,
  }
}

function twError(kind: EscrowServiceError["kind"], code: string | null) {
  return new EscrowServiceError({
    kind,
    operation: "buildDeploy",
    code,
    traceId: "trace-1",
  })
}

const rows = () =>
  db.escrowTransaction.findMany({
    where: { orderId: order.id },
    orderBy: { builtAt: "asc" },
  })
const escrows = () => db.escrow.findMany({ where: { orderId: order.id } })

/** Deploy built, signed, sent and landed: the escrow is recorded. */
async function deployed() {
  const deploy = await answer(await prepare(), 200)
  await answer(await submit(String(deploy.id), String(deploy.unsignedXdr)), 202)
  vi.mocked(findTransaction).mockResolvedValue(landed())
  await answer(await confirm(String(deploy.id)), 200)
  vi.mocked(findTransaction).mockResolvedValue(sighting())
  return deploy
}

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  seller = await person()
  buyer = await person()
  issuer = Keypair.random().publicKey()
  CONTRACT = StrKey.encodeContract(randomBytes(32))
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
    sellerId: seller.userId,
    sellerAddress: seller.keypair.publicKey(),
    buyerId: buyer.userId,
    buyerAddress: buyer.keypair.publicKey(),
    assetIssuer: issuer,
    depositDeadlineAt: new Date(Date.now() + 15 * 60_000),
  })
  vi.mocked(findTransaction).mockResolvedValue(sighting())
  vi.mocked(readWallet).mockResolvedValue(READY)
  tw.buildDeploy.mockImplementation(async () => ({
    ...built(),
    contractId: CONTRACT,
  }))
  tw.buildFund.mockImplementation(async () => built())
  tw.sendTransaction.mockImplementation(async () => ({
    result: "deployed",
    txHash: "x",
    ledger: 6416164,
    contractId: CONTRACT,
  }))
  tw.readOnChainEscrow.mockImplementation(async () => onChain())
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(tw)) mock.mockReset()
  vi.mocked(findTransaction).mockReset()
  vi.mocked(readWallet).mockReset()
})

describe("building the deploy", () => {
  it("builds it from the frozen conditions and the platform wallets only", async () => {
    // Current settings and the offer changed after the order: they do not count.
    vi.spyOn(serverEnv.escrow, "platformFeePercent", "get").mockReturnValue("2")
    await db.offer.update({
      where: { id: order.offerId },
      data: { price: "0.5", assetCode: "EURC" },
    })

    const body = await answer(await prepare(), 200)

    expect(tw.buildDeploy).toHaveBeenCalledOnce()
    const [payload] = tw.buildDeploy.mock.calls[0] as [unknown]
    expect(payload).toEqual(expectedConfig())
    const text = JSON.stringify(payload)
    for (const personal of [
      seller.userId,
      buyer.userId,
      order.paymentDetailsCiphertext,
      order.paymentMethodCode,
    ]) {
      expect(text).not.toContain(personal)
    }
    const [row] = await rows()
    expect(body).toEqual({
      id: row?.id,
      action: "DEPLOY",
      unsignedXdr: row?.unsignedXdr,
      txHash: row?.txHash,
      expiresAt: row?.expiresAt.toISOString(),
    })
    expect(row).toMatchObject({
      status: "BUILT",
      contractId: CONTRACT,
      escrowId: null,
      signerRole: "SELLER",
    })
    expect(await escrows()).toEqual([])
  })

  it("returns the same deploy: built twice, two tabs at once, a reload", async () => {
    const first = await answer(await prepare(), 200)
    const again = await answer(await prepare(), 200)
    expect(again).toEqual(first)
    expect(tw.buildDeploy).toHaveBeenCalledOnce()

    await db.escrowTransaction.deleteMany({ where: { orderId: order.id } })
    tw.buildDeploy.mockClear()
    const tabs = await Promise.all([prepare(), prepare(), prepare()])
    const ids = await Promise.all(
      tabs.map(async (tab) => (await answer(tab, 200)).id)
    )
    expect(new Set(ids).size).toBe(1)
    expect(await rows()).toHaveLength(1)
  })

  it("returns a deploy past our clock while the network can still take it; builds anew only past the network", async () => {
    const past = Math.floor(Date.now() / 1000) - 30
    const old = await createEscrowTransaction(order, {
      action: "DEPLOY",
      unsignedXdr: unsigned(past),
      expiresAt: new Date(past * 1000),
      contractId: CONTRACT,
    })

    expect((await answer(await prepare(), 200)).id).toBe(old.id)
    expect(tw.buildDeploy).not.toHaveBeenCalled()

    vi.mocked(findTransaction).mockResolvedValue(pastExpiry())
    const fresh = await answer(await prepare(), 200)
    expect(fresh.id).not.toBe(old.id)
    expect(tw.buildDeploy).toHaveBeenCalledOnce()
    expect((await rows()).map(({ status }) => status)).toEqual([
      "EXPIRED",
      "BUILT",
    ])
  })

  it("builds nothing while a deploy is SUBMITTED, also after the deadline", async () => {
    const deploy = await answer(await prepare(), 200)
    await submit(String(deploy.id), String(deploy.unsignedXdr))

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "TRANSACTION_IN_FLIGHT",
    })
    expect(await answer(await status(), 200)).toMatchObject({
      step: "WAIT",
      transaction: { id: deploy.id, status: "SUBMITTED" },
    })
    expect(tw.buildDeploy).toHaveBeenCalledOnce()
  })

  it("only the seller, with the wallet of the order, from the app", async () => {
    expect(await answer(await prepare(buyer), 403)).toMatchObject({
      code: "ACTOR_NOT_ALLOWED",
    })
    expect(await answer(await prepare(await person()), 404)).toMatchObject({
      code: "ORDER_NOT_FOUND",
    })
    await answer(await prepare(null), 401)
    await answer(await prepare(seller, "https://evil.example"), 403)
    expect(tw.buildDeploy).not.toHaveBeenCalled()
    expect(await rows()).toEqual([])
  })

  it("a held order: refused before calling Trustless Work (#59, FR-023)", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "ESCROW_CHANGED" },
    })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "ORDER_ON_HOLD",
    })
    expect(tw.buildDeploy).not.toHaveBeenCalled()
    expect(await rows()).toEqual([])
  })

  it("refuses a deposit after the deadline at build, and at submit", async () => {
    const deploy = await answer(await prepare(), 200)
    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: new Date(Date.now() - 1000) },
    })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "DEADLINE_PASSED",
    })
    expect(
      await answer(
        await submit(String(deploy.id), String(deploy.unsignedXdr)),
        409
      )
    ).toMatchObject({ code: "DEADLINE_PASSED" })
    expect(tw.buildDeploy).toHaveBeenCalledOnce()
    expect(tw.sendTransaction).not.toHaveBeenCalled()
  })

  it.each([
    ["cancelled", { state: "CANCELLED" as const }, "TRANSITION_NOT_ALLOWED"],
    [
      "settling a cancellation",
      { settlementIntent: "SELLER_CANCELLATION" as const },
      "SETTLEMENT_PENDING",
    ],
  ])(
    "an order %s while Trustless Work builds: refused under the lock, nothing stored",
    async (_, change, code) => {
      tw.buildDeploy.mockImplementation(async () => {
        await db.order.update({ where: { id: order.id }, data: change })
        return { ...built(), contractId: CONTRACT }
      })

      expect(await answer(await prepare(), 409)).toMatchObject({ code })
      expect(await rows()).toEqual([])
    }
  )

  it.each<[string, Partial<typeof READY>, string[]]>([
    ["XLM", { xlm: "4.9999999" }, ["NO_XLM"]],
    [
      "the trustline",
      { hasTrustline: false, assetBalance: "0" },
      ["NO_TRUSTLINE", "NO_USDC"],
    ],
    ["USDC", { assetBalance: "49.9999999" }, ["NO_USDC"]],
    [
      "an account",
      { exists: false, xlm: "0", hasTrustline: false, assetBalance: "0" },
      ["NO_XLM", "NO_TRUSTLINE", "NO_USDC"],
    ],
  ])(
    "a seller without %s: refused before any signature",
    async (_, wallet, problems) => {
      vi.mocked(readWallet).mockResolvedValue({ ...READY, ...wallet })

      expect(await answer(await prepare(), 409)).toMatchObject({
        code: "WALLET_NOT_READY",
        problems,
      })
      expect(await answer(await status(), 200)).toMatchObject({
        readiness: { problems },
      })
      expect(tw.buildDeploy).not.toHaveBeenCalled()
    }
  )

  it("Horizon down: 503 STELLAR_UNAVAILABLE, nothing built", async () => {
    vi.mocked(readWallet).mockRejectedValue(
      new HttpError("down", { kind: "network", status: null })
    )

    expect(await answer(await prepare(), 503)).toMatchObject({
      code: "STELLAR_UNAVAILABLE",
    })
    expect(await answer(await status(), 200)).toMatchObject({
      readiness: null,
    })
    expect(tw.buildDeploy).not.toHaveBeenCalled()
  })

  it.each([
    [
      "the buyer cannot receive the asset",
      twError("rejected", "ESCROW_RECEIVER_TRUSTLINE_MISSING"),
      409,
      "BUYER_TRUSTLINE_MISSING",
    ],
    [
      "a fractional platform fee (TW-API-7)",
      twError("rejected", "BAD_REQUEST"),
      502,
      "ESCROW_CONFIG_REJECTED",
    ],
    ["it is down", twError("unavailable", null), 503, "ESCROW_UNAVAILABLE"],
    [
      "it rate-limits",
      twError("rate_limited", "TOO_MANY_REQUESTS"),
      503,
      "ESCROW_UNAVAILABLE",
    ],
    ["it times out", twError("timeout", null), 503, "ESCROW_UNAVAILABLE"],
  ])(
    "Trustless Work refuses because %s: a clear error, no row",
    async (_, error, httpStatus, code) => {
      tw.buildDeploy.mockRejectedValue(error)

      expect(await answer(await prepare(), httpStatus)).toMatchObject({
        code,
      })
      expect(await rows()).toEqual([])
    }
  )

  it("two roles on one wallet: refused before calling Trustless Work", async () => {
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue({
      ...wallets,
      arbiter: buyer.keypair.publicKey() as StellarAccountAddress,
    })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "ESCROW_ROLES_INVALID",
    })
    expect(tw.buildDeploy).not.toHaveBeenCalled()
  })

  it("without the escrow settings: its own code, and the order still opens", async () => {
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(null)

    for (const response of [await prepare(), await status()]) {
      expect(await answer(response, 503)).toMatchObject({
        code: "ESCROW_UNAVAILABLE",
      })
    }
    await answer(await orderGet(request(seller, "GET"), params()), 200)
    expect(tw.buildDeploy).not.toHaveBeenCalled()
  })
})

describe("recording the escrow (deploy effect)", () => {
  it("only after the network confirms the deploy and the contract matches", async () => {
    const deploy = await answer(await prepare(), 200)
    await answer(
      await submit(String(deploy.id), String(deploy.unsignedXdr)),
      202
    )
    await answer(await confirm(String(deploy.id)), 200)
    expect(await escrows()).toEqual([])
    expect(tw.readOnChainEscrow).not.toHaveBeenCalled()

    vi.mocked(findTransaction).mockResolvedValue(landed())
    await answer(await confirm(String(deploy.id)), 200)

    expect(tw.readOnChainEscrow).toHaveBeenCalledWith(CONTRACT)
    const [escrow] = await escrows()
    expect(escrow).toMatchObject({
      contractId: CONTRACT,
      network: "testnet",
      deployTxHash: deploy.txHash,
    })
    expect((await rows())[0]).toMatchObject({
      status: "CONFIRMED",
      escrowId: escrow?.id,
    })
    vi.mocked(findTransaction).mockResolvedValue(sighting())
    expect(await answer(await status(buyer), 200)).toMatchObject({
      step: "FUND",
      contractId: CONTRACT,
      readiness: null,
    })
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: order.id } })).state
    ).toBe("CREATED")
  })

  it("with a lagging indexer: the predicted contract is read", async () => {
    tw.sendTransaction.mockResolvedValue({
      result: "indexer_lagging",
      txHash: "x",
      ledger: 6416164,
    })

    await deployed()

    expect(await escrows()).toMatchObject([{ contractId: CONTRACT }])
  })

  it("confirmed twice, and at once: one escrow", async () => {
    const deploy = await deployed()
    vi.mocked(findTransaction).mockResolvedValue(landed())
    await Promise.all([
      confirm(String(deploy.id)),
      confirm(String(deploy.id)),
      confirm(String(deploy.id)),
    ])

    expect(await escrows()).toHaveLength(1)
  })

  it("two confirmations racing to record: one escrow, the deploy linked", async () => {
    const deploy = await answer(await prepare(), 200)
    await submit(String(deploy.id), String(deploy.unsignedXdr))
    vi.mocked(findTransaction).mockResolvedValue(landed())
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    tw.readOnChainEscrow.mockImplementation(async () => {
      await held
      return onChain()
    })

    const racing = [confirm(String(deploy.id)), confirm(String(deploy.id))]
    await new Promise((resolve) => setTimeout(resolve, 200))
    release()
    for (const response of await Promise.all(racing)) {
      await answer(response, 200)
    }

    const [escrow, ...more] = await escrows()
    expect(more).toEqual([])
    expect((await rows())[0]?.escrowId).toBe(escrow?.id)
  })

  it("the contract cannot be read yet: no escrow and no second deploy; recorded at the next confirmation", async () => {
    tw.readOnChainEscrow.mockRejectedValue(twError("unavailable", null))
    const deploy = await deployed()

    expect(await escrows()).toEqual([])
    expect(await answer(await status(), 200)).toMatchObject({ step: "WAIT" })
    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "TRANSACTION_IN_FLIGHT",
    })
    expect(tw.buildDeploy).toHaveBeenCalledOnce()

    tw.readOnChainEscrow.mockImplementation(async () => onChain())
    await answer(await confirm(String(deploy.id)), 200)
    expect(await escrows()).toHaveLength(1)
  })

  it.each<[string, () => Partial<DeployedEscrow & { contractId: string }>]>([
    [
      "another receiver",
      () => ({ roles: { ...onChain().roles, receiver: "GOTHER" } }),
    ],
    [
      "another amount",
      () => ({ amount: "5.0000000" as DeployedEscrow["amount"] }),
    ],
    ["another asset", () => ({ trustline: { address: "COTHER" } })],
    ["another fee", () => ({ platformFee: 2 })],
    ["another contract", () => ({ contractId: "COTHER" })],
  ])(
    "a contract with %s: no escrow, an alert, and never a second deploy",
    async (_, change) => {
      tw.readOnChainEscrow.mockImplementation(async () => ({
        ...onChain(),
        ...change(),
      }))

      await deployed()

      expect(await escrows()).toEqual([])
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining('"event":"escrow.config_mismatch"')
      )
      expect(await answer(await prepare(), 409)).toMatchObject({
        code: "TRANSACTION_IN_FLIGHT",
      })
      expect(tw.buildDeploy).toHaveBeenCalledOnce()
    }
  )
})

describe("building the fund", () => {
  it("only on a recorded escrow, for the exact order amount, by the seller", async () => {
    await deployed()
    const [escrow] = await escrows()

    expect(await answer(await prepare(buyer), 403)).toMatchObject({
      code: "ACTOR_NOT_ALLOWED",
    })
    const fund = await answer(await prepare(), 200)

    expect(fund.action).toBe("FUND")
    expect(tw.buildFund).toHaveBeenCalledExactlyOnceWith({
      contractId: CONTRACT,
      signer: seller.keypair.publicKey(),
      amount: "50",
    })
    expect(await rows()).toMatchObject([
      { action: "DEPLOY", status: "CONFIRMED" },
      {
        action: "FUND",
        status: "BUILT",
        escrowId: escrow?.id,
        contractId: CONTRACT,
      },
    ])
  })

  it("a fund not signed: the same fund again; once expired, a new fund on the same escrow", async () => {
    await deployed()
    const first = await answer(await prepare(), 200)
    expect((await answer(await prepare(), 200)).id).toBe(first.id)

    vi.mocked(findTransaction).mockResolvedValue(pastExpiry())
    const second = await answer(await prepare(), 200)

    expect(second.id).not.toBe(first.id)
    expect(second.action).toBe("FUND")
    expect(tw.buildDeploy).toHaveBeenCalledOnce()
    expect(tw.buildFund).toHaveBeenCalledTimes(2)
    expect(await escrows()).toHaveLength(1)
    expect(
      (await rows()).map(({ action, status }) => `${action} ${status}`)
    ).toEqual(["DEPLOY CONFIRMED", "FUND EXPIRED", "FUND BUILT"])
  })

  it("a confirmed fund: VERIFY, nothing more to build, and the order is still CREATED (#50 moves it)", async () => {
    await deployed()
    const fund = await answer(await prepare(), 200)
    tw.sendTransaction.mockResolvedValue({
      result: "submitted",
      txHash: "x",
      ledger: 6416170,
    })
    await answer(await submit(String(fund.id), String(fund.unsignedXdr)), 202)
    vi.mocked(findTransaction).mockResolvedValue(landed())
    await answer(await confirm(String(fund.id)), 200)

    expect(await answer(await status(), 200)).toMatchObject({
      step: "VERIFY",
    })
    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "DEPOSIT_SENT",
    })
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: order.id } })).state
    ).toBe("CREATED")
  })
})

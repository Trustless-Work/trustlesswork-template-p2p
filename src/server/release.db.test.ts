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
import { POST as releaseRoute } from "@/app/api/orders/[id]/release/route"
import { calculateSettlement } from "@/domain/money"
import type { Escrow, Order } from "@/generated/prisma/client"
import type { OrderState } from "@/generated/prisma/enums"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import {
  findTransaction,
  readLandedInvocation,
  readTransactionEffects,
} from "@/lib/stellar-network"
import type { NetworkSighting } from "@/lib/stellar-transaction"
import { EscrowServiceError } from "@/lib/trustless-work/errors"
import type { DecimalAmount } from "@/types"

import { liftHold } from "./hold"
import { reconcileOrder } from "./reconciliation"
import { newSchedulerMemory, runTick } from "./scheduler"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readLandedInvocation: vi.fn(),
  readTransactionEffects: vi.fn(),
  readTransactionSource: vi.fn(),
}))
const tw = {
  buildApproveAndRelease: vi.fn(),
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

interface Person {
  keypair: Keypair
  userId: string
  token: string
}

const AMOUNT = "1.2345678"
const STROOPS = BigInt(12_345_678)
const L = 6_500_000
const PROTOCOL = "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF"
const OPTIONS = { requestId: "release-test" }
const hash = () => randomBytes(32).toString("hex")
const minutes = (n: number) => new Date(Date.now() + n * 60_000)

let seller: Person
let buyer: Person
let wallets: PlatformAddresses
let usdc: string
let contractId: string
let order: Order
let escrow: Escrow
let sequence = 1000
let released = false

async function person(address = Keypair.random()): Promise<Person> {
  const { session, token } = await createSession(address.publicKey())
  return { keypair: address, userId: session.userId, token }
}

/** What Trustless Work builds: one contract call, by `source`, valid for 5 minutes. */
function built({
  source = seller.keypair.publicKey(),
  contract = contractId,
  fn = "approve_and_release_milestones",
  signer = seller.keypair.publicKey(),
  indexes = [0],
  extraOperation = false,
} = {}): string {
  sequence += 1
  const builder = new TransactionBuilder(
    new Account(source, String(sequence)),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }
  ).addOperation(
    Operation.invokeContractFunction({
      contract,
      function: fn,
      args: [
        new Address(signer).toScVal(),
        new Address(PROTOCOL).toScVal(),
        xdr.ScVal.scvVec(
          indexes.map((index) => nativeToScVal(index, { type: "u32" }))
        ),
      ],
    })
  )
  if (extraOperation) {
    builder.addOperation(Operation.bumpSequence({ bumpTo: "0" }))
  }
  return builder
    .setTimebounds(0, Math.floor(Date.now() / 1000) + 300)
    .build()
    .toXDR()
}

function signed(unsignedXdr: string, by = seller.keypair): string {
  const transaction = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET)
  transaction.sign(by)
  return transaction.toXDR()
}

function request(
  who: Person | null,
  body?: unknown,
  origin = "http://localhost:3000"
) {
  return new NextRequest("http://localhost:3000/api/orders/x", {
    method: "POST",
    headers: {
      origin,
      ...(who && { cookie: `p2p_session=${who.token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const prepare = (who: Person | null = seller, origin?: string) =>
  releaseRoute(request(who, undefined, origin), {
    params: Promise.resolve({ id: order.id }),
  })
const submit = (txId: string, signedXdr: string, who = seller) =>
  submitRoute(request(who, { signedXdr }), {
    params: Promise.resolve({ id: order.id, txId }),
  })
const confirm = (txId: string, who: Person = seller) =>
  confirmRoute(request(who), {
    params: Promise.resolve({ id: order.id, txId }),
  })

async function answer(response: Response, status: number) {
  const body = (await response.json()) as Record<string, unknown>
  expect({ status: response.status, body }).toMatchObject({ status })
  return body
}

function sighting(overrides: Partial<NetworkSighting> = {}): NetworkSighting {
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
/** By hash: the fund landed at L, `release` at `ledger` when given. */
function network(release?: {
  txHash: string
  ledger: number
  closedAt?: Date
}) {
  vi.mocked(findTransaction).mockImplementation(async (txHash) =>
    release && txHash === release.txHash
      ? sighting({
          status: "SUCCESS",
          ledger: release.ledger,
          closedAt: release.closedAt ?? new Date(),
        })
      : sighting()
  )
}
const pastExpiry = () =>
  vi
    .mocked(findTransaction)
    .mockResolvedValue(
      sighting({ latestLedgerCloseTime: new Date(Date.now() + 3600_000) })
    )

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
    credit(PROTOCOL, protocolFee, 1),
    credit(wallets.platform, platformFee, 2),
    credit(buyer.keypair.publicKey(), net, 3),
  ]
}

function onChain() {
  const sellerAddress = seller.keypair.publicKey()
  return {
    contractId,
    engagementId: order.id,
    amount: AMOUNT,
    platformFee: 1,
    trustline: { address: usdc },
    roles: {
      approvers: [sellerAddress],
      serviceProviders: [buyer.keypair.publicKey()],
      releaseSigners: [sellerAddress],
      disputeResolvers: [wallets.arbiter, wallets.settlementResolver],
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

const page = (data: unknown[]) => ({ data, hasMore: false, nextCursor: null })
const stored = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const rowOf = (id: string) =>
  db.escrowTransaction.findUniqueOrThrow({ where: { id } })
const moneyOut = () =>
  db.moneyMovement.findMany({
    where: { orderId: order.id, kind: { not: "DEPOSIT" } },
  })
const stroopsOf = (
  rows: { amount: { mul(n: number): { toFixed(d: number): string } } }[]
) =>
  rows.reduce(
    (sum, { amount }) => sum + BigInt(amount.mul(10_000_000).toFixed(0)),
    BigInt(0)
  )
const alerts = () =>
  db.auditLog.findMany({
    where: { action: "INTEGRITY_ALERT", entityId: order.id },
  })
const history = async () =>
  (
    await db.orderTransition.findMany({
      where: { orderId: order.id },
      orderBy: { sequence: "asc" },
    })
  ).map(({ reason, toState }) => [reason, toState])
const setOrder = (data: Parameters<typeof db.order.update>[0]["data"]) =>
  db.order.update({ where: { id: order.id }, data })
const hold = () =>
  setOrder({ holdAt: new Date(), holdCode: "PLATFORM_KEY_OUTSIDE_APP" })
/** A scheduler run, with no page open. */
const tick = async () => {
  await runTick({ requestId: "tick", memory: newSchedulerMemory() })
}

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  released = false
  seller = await person()
  buyer = await person()
  const issuer = Keypair.random().publicKey()
  usdc = new Asset("USDC", issuer).contractId(Networks.TESTNET)
  contractId = StrKey.encodeContract(randomBytes(32))
  wallets = {
    platform: Keypair.random().publicKey(),
    settlementResolver: Keypair.random().publicKey(),
    admin: Keypair.random().publicKey(),
    arbiter: Keypair.random().publicKey(),
  } as PlatformAddresses
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(
    wallets
  )

  // In PAYMENT_MARKED after a verified deposit at L and the buyer's notice.
  order = await createOrder({
    sellerId: seller.userId,
    sellerAddress: seller.keypair.publicKey(),
    buyerId: buyer.userId,
    buyerAddress: buyer.keypair.publicKey(),
    assetIssuer: issuer,
    assetAmount: AMOUNT,
    state: "PAYMENT_MARKED",
    version: 3,
    paymentDeadlineAt: minutes(-30),
    confirmationDeadlineAt: minutes(60),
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
    submittedAt: minutes(-50),
    confirmedAt: minutes(-50),
  })
  const notice = await createEscrowTransaction(order, {
    action: "MARK_PAID",
    status: "CONFIRMED",
    signerRole: "BUYER",
    signerAddress: order.buyerAddress,
    escrowId: escrow.id,
    contractId,
    ledgerSeq: BigInt(L + 1),
    submittedAt: minutes(-2),
    confirmedAt: minutes(-2),
  })
  for (const [sequenceNo, reason, toState, escrowTransactionId] of [
    [2, "DEPOSIT_VERIFIED", "IN_CUSTODY", fund.id],
    [3, "PAYMENT_NOTICE", "PAYMENT_MARKED", notice.id],
  ] as const) {
    await db.orderTransition.create({
      data: {
        orderId: order.id,
        sequence: sequenceNo,
        toState,
        actorRole: "SELLER",
        actorId: seller.userId,
        reason,
        escrowTransactionId,
        requestId: "test",
      },
    })
  }

  network()
  tw.buildApproveAndRelease.mockImplementation(async () => ({
    unsignedXdr: built(),
  }))
  tw.sendTransaction.mockResolvedValue({
    result: "submitted",
    txHash: "x",
    ledger: L + 3,
  })
  tw.readOnChainEscrow.mockImplementation(async () => onChain())
  tw.readOnChainBalance.mockImplementation(async () =>
    released ? "0" : AMOUNT
  )
  tw.readEscrowDeposits.mockResolvedValue(
    page([
      {
        fromAddress: order.sellerAddress,
        amount: AMOUNT,
        txHash: fund.txHash,
        ledgerSeq: L,
        ledgerClosedAt: minutes(-50).toISOString(),
        assetInfo: { contractId: usdc },
      },
    ])
  )
  tw.readEscrowEvents.mockResolvedValue(page([]))
  vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))
  vi.mocked(readLandedInvocation).mockRejectedValue(new Error("not needed"))
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(tw)) mock.mockReset()
  vi.mocked(findTransaction).mockReset()
  vi.mocked(readTransactionEffects).mockReset()
  vi.mocked(readLandedInvocation).mockReset()
})

/** The seller prepares, signs and submits; the network has not shown it yet. */
async function sent() {
  const body = await answer(await prepare(), 200)
  const id = String(body.id)
  const signedXdr = signed(String(body.unsignedXdr))
  await answer(await submit(id, signedXdr), 202)
  return { id, signedXdr, txHash: String(body.txHash) }
}

describe("preparing the release (T016, FR-011, FR-013)", () => {
  it("the seller in PAYMENT_MARKED before the deadline gets one approve-and-release [0] to sign", async () => {
    const response = await prepare()
    const body = await answer(response, 200)

    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(tw.buildApproveAndRelease).toHaveBeenCalledExactlyOnceWith({
      contractId,
      signer: order.sellerAddress,
      milestoneIndexes: [0],
    })
    expect(body).toMatchObject({
      action: "APPROVE_AND_RELEASE",
      unsignedXdr: expect.any(String),
    })
    expect(await rowOf(String(body.id))).toMatchObject({
      action: "APPROVE_AND_RELEASE",
      status: "BUILT",
      signerRole: "SELLER",
      signerAddress: order.sellerAddress,
      requestedById: seller.userId,
      contractId,
      escrowId: escrow.id,
      txHash: body.txHash,
    })
  })

  it("the same build while it is valid; two tabs at once store one build", async () => {
    const [a, b] = await Promise.all([prepare(), prepare()])
    const first = await answer(a, 200)
    expect((await answer(b, 200)).id).toBe(first.id)
    expect((await answer(await prepare(), 200)).id).toBe(first.id)
    expect(
      await db.escrowTransaction.count({
        where: { orderId: order.id, action: "APPROVE_AND_RELEASE" },
      })
    ).toBe(1)
  })

  it("the buyer 403; a stranger, the arbiter and another order 404; no session 401; another site 403", async () => {
    expect(await answer(await prepare(buyer), 403)).toMatchObject({
      code: "ACTOR_NOT_ALLOWED",
    })
    for (const who of [
      await person(),
      await person(Keypair.fromPublicKey(wallets.arbiter) as Keypair),
    ]) {
      expect(await answer(await prepare(who), 404)).toMatchObject({
        code: "ORDER_NOT_FOUND",
      })
    }
    await answer(await prepare(null), 401)
    await answer(await prepare(seller, "https://example.com"), 403)
    expect(tw.buildApproveAndRelease).not.toHaveBeenCalled()
  })

  it("a session whose wallet is not the one frozen in the order: 403", async () => {
    // The seller's account now signs in with another wallet (F-02): the order keeps the old one.
    await db.user.update({
      where: { id: seller.userId },
      data: { walletAddress: Keypair.random().publicKey() },
    })

    expect(await answer(await prepare(), 403)).toMatchObject({
      code: "ACTOR_NOT_ALLOWED",
    })
    expect(tw.buildApproveAndRelease).not.toHaveBeenCalled()
  })

  it.each<OrderState>([
    "CREATED",
    "IN_CUSTODY",
    "IN_DISPUTE",
    "COMPLETED",
    "CANCELLED",
  ])(
    "never in %s, before or after the notice: 409, nothing built",
    async (state) => {
      await setOrder({ state })

      expect(await answer(await prepare(), 409)).toMatchObject({
        code: "ORDER_STATE_NOT_ALLOWED",
      })
      // The buyer is refused as the actor, whatever the state.
      expect(await answer(await prepare(buyer), 403)).toMatchObject({
        code: "ACTOR_NOT_ALLOWED",
      })
      expect(tw.buildApproveAndRelease).not.toHaveBeenCalled()
    }
  )

  it("held: 409 ORDER_ON_HOLD, nothing built", async () => {
    await hold()

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "ORDER_ON_HOLD",
    })
    expect(tw.buildApproveAndRelease).not.toHaveBeenCalled()
  })

  it("after the confirmation deadline: 409 DEADLINE_PASSED, nothing built (US3 #6)", async () => {
    await setOrder({ confirmationDeadlineAt: minutes(-1) })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "DEADLINE_PASSED",
    })
    expect(tw.buildApproveAndRelease).not.toHaveBeenCalled()
  })

  it.each([
    ["a hold", () => hold(), "ORDER_ON_HOLD"],
    [
      "a dispute",
      () => setOrder({ state: "IN_DISPUTE" }),
      "ORDER_STATE_NOT_ALLOWED",
    ],
    [
      "the deadline",
      () => setOrder({ confirmationDeadlineAt: minutes(-1) }),
      "DEADLINE_PASSED",
    ],
  ] as const)(
    "%s while Trustless Work builds: refused under the lock, nothing stored",
    async (_, meanwhile, code) => {
      tw.buildApproveAndRelease.mockImplementation(async () => {
        await meanwhile()
        return { unsignedXdr: built() }
      })

      expect(await answer(await prepare(), 409)).toMatchObject({ code })
      expect(
        await db.escrowTransaction.count({
          where: { orderId: order.id, action: "APPROVE_AND_RELEASE" },
        })
      ).toBe(0)
    }
  )

  it.each([
    ["another function", { fn: "dispute_escrow" }],
    ["another contract", { contract: StrKey.encodeContract(randomBytes(32)) }],
    ["another milestone", { indexes: [1] }],
    ["two milestones", { indexes: [0, 1] }],
    ["another signer argument", { signer: Keypair.random().publicKey() }],
    ["a second operation", { extraOperation: true }],
  ])(
    "a build that is not exactly this release (%s): refused and alerted, never stored",
    async (_, change) => {
      tw.buildApproveAndRelease.mockResolvedValue({
        unsignedXdr: built(change),
      })

      expect(await answer(await prepare(), 503)).toMatchObject({
        code: "ESCROW_UNAVAILABLE",
      })
      expect(
        await db.escrowTransaction.count({
          where: { orderId: order.id, action: "APPROVE_AND_RELEASE" },
        })
      ).toBe(0)
      const logged = vi
        .mocked(console.error)
        .mock.calls.map(([line]) => String(line))
        .filter((line) => line.includes("release.build_mismatch"))
      expect(logged).toHaveLength(1)
      expect(logged[0]).toContain('"alert":true')
    }
  )

  it("a build for another source account is refused, never stored", async () => {
    tw.buildApproveAndRelease.mockResolvedValue({
      unsignedXdr: built({ source: Keypair.random().publicKey() }),
    })

    await answer(await prepare(), 503)
    expect(
      await db.escrowTransaction.count({
        where: { orderId: order.id, action: "APPROVE_AND_RELEASE" },
      })
    ).toBe(0)
  })

  it("Trustless Work does not build: 503 ESCROW_UNAVAILABLE", async () => {
    tw.buildApproveAndRelease.mockRejectedValue(
      new EscrowServiceError({
        kind: "rejected",
        operation: "buildApproveAndRelease",
        code: "ESCROW_SIGNER_MUST_BE_APPROVER_AND_RELEASE_SIGNER",
        traceId: "t",
      })
    )

    expect(await answer(await prepare(), 503)).toMatchObject({
      code: "ESCROW_UNAVAILABLE",
    })
  })
})

describe("sending the release (T016, FR-031): checked again, refused before the network", () => {
  async function preparedAndSigned() {
    const body = await answer(await prepare(), 200)
    return { id: String(body.id), signedXdr: signed(String(body.unsignedXdr)) }
  }

  it.each([
    [
      "the deadline passed",
      () => setOrder({ confirmationDeadlineAt: minutes(-1) }),
      "DEADLINE_PASSED",
    ],
    ["a hold", () => hold(), "ORDER_ON_HOLD"],
    [
      "a dispute",
      () => setOrder({ state: "IN_DISPUTE" }),
      "TRANSITION_NOT_ALLOWED",
    ],
  ] as const)(
    "%s between preparing and sending: refused, never relayed, still BUILT",
    async (_, meanwhile, code) => {
      const { id, signedXdr } = await preparedAndSigned()
      await meanwhile()

      expect(await answer(await submit(id, signedXdr), 409)).toMatchObject({
        code,
      })
      expect(tw.sendTransaction).not.toHaveBeenCalled()
      expect((await rowOf(id)).status).toBe("BUILT")
    }
  )

  it("only the seller sends it: the buyer 403", async () => {
    const { id, signedXdr } = await preparedAndSigned()

    expect(await answer(await submit(id, signedXdr, buyer), 403)).toMatchObject(
      {
        code: "ACTOR_NOT_ALLOWED",
      }
    )
    expect(tw.sendTransaction).not.toHaveBeenCalled()
  })

  it("two tabs send at once: one relay", async () => {
    const { id, signedXdr } = await preparedAndSigned()

    const answers = await Promise.all([
      submit(id, signedXdr),
      submit(id, signedXdr),
    ])

    expect(answers.map(({ status }) => status).sort()).toEqual([202, 409])
    expect(tw.sendTransaction).toHaveBeenCalledOnce()
  })
})

describe("the effect of a confirmed release (T017, FR-014, FR-015)", () => {
  it("COMPLETED once landed and the chain reads released; payout + fees = amount, to the stroop", async () => {
    const { id, txHash } = await sent()
    network({ txHash, ledger: L + 3 })
    released = true

    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "COMPLETED",
    })
    expect((await history()).at(-1)).toEqual([
      "SELLER_CONFIRMATION",
      "COMPLETED",
    ])
    const transition = await db.orderTransition.findFirstOrThrow({
      where: { orderId: order.id, reason: "SELLER_CONFIRMATION" },
    })
    expect(transition).toMatchObject({
      escrowTransactionId: id,
      actorId: seller.userId,
    })
    const rows = await moneyOut()
    expect(rows.map(({ kind }) => kind).sort()).toEqual([
      "PAYOUT_TO_BUYER",
      "PLATFORM_FEE",
      "PROTOCOL_FEE",
    ])
    expect(stroopsOf(rows)).toBe(STROOPS)
    expect((await stored()).closedAt).not.toBeNull()

    // Again, from the other party and from a reconciliation: nothing more.
    await answer(await confirm(id, buyer), 200)
    await reconcileOrder(order.id, OPTIONS)
    expect(await moneyOut()).toHaveLength(3)
    expect(await history()).toHaveLength(3)
    expect(await alerts()).toHaveLength(0)
  })

  it("landed but the chain does not read released yet: CONFIRMED, effect pending; a scheduler run applies it (FR-037)", async () => {
    const { id, txHash } = await sent()
    network({ txHash, ledger: L + 3 })

    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "PAYMENT_MARKED",
    })
    expect(await history()).toHaveLength(2)

    released = true
    await parkOtherOrders()
    await tick()

    expect(await stored()).toMatchObject({ state: "COMPLETED" })
    expect(stroopsOf(await moneyOut())).toBe(STROOPS)
    expect(await alerts()).toHaveLength(0)
  })

  it("Horizon effects not readable yet: never COMPLETED; a scheduler run completes it with its rows", async () => {
    const { id, txHash } = await sent()
    network({ txHash, ledger: L + 3 })
    released = true
    vi.mocked(readTransactionEffects).mockRejectedValue(
      new Error("not ingested")
    )

    expect(await answer(await confirm(id), 200)).toMatchObject({
      orderState: "PAYMENT_MARKED",
    })
    expect(await moneyOut()).toHaveLength(0)

    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))
    // The tick settles only what was sent more than a moment ago.
    await db.escrowTransaction.update({
      where: { id },
      data: { submittedAt: minutes(-1) },
    })
    await parkOtherOrders()
    await tick()

    expect(await rowOf(id)).toMatchObject({ status: "CONFIRMED" })
    expect(await stored()).toMatchObject({ state: "COMPLETED" })
    expect(stroopsOf(await moneyOut())).toBe(STROOPS)
  })

  it("a CONFIRMED release with no transition and effects not readable: waits; a scheduler run applies it (FR-037)", async () => {
    const release = await createEscrowTransaction(order, {
      action: "APPROVE_AND_RELEASE",
      status: "CONFIRMED",
      escrowId: escrow.id,
      contractId,
      requestedById: seller.userId,
      ledgerSeq: BigInt(L + 3),
      submittedAt: minutes(-1),
      confirmedAt: minutes(-1),
    })
    released = true
    vi.mocked(readTransactionEffects).mockRejectedValue(
      new Error("not ingested")
    )
    await parkOtherOrders()
    await tick()
    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })

    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects(AMOUNT))
    await tick()

    expect(await stored()).toMatchObject({ state: "COMPLETED" })
    expect(
      await db.orderTransition.count({
        where: { escrowTransactionId: release.id },
      })
    ).toBe(1)
    expect(stroopsOf(await moneyOut())).toBe(STROOPS)
  })

  it("held when it lands: CONFIRMED, PAYMENT_MARKED; applied by a scheduler run after the lift", async () => {
    const { id, txHash } = await sent()
    network({ txHash, ledger: L + 3 })
    released = true
    await hold()

    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "PAYMENT_MARKED",
    })

    await liftHold(order.id, {
      reason: "Checked the release on the chain",
      requestId: "lift",
    })
    await parkOtherOrders()
    await tick()

    expect(await stored()).toMatchObject({ state: "COMPLETED", holdAt: null })
  })

  it("signed before the confirmation deadline, confirmed after it: COMPLETED, not IN_DISPUTE (US3 #7)", async () => {
    const { id, txHash } = await sent()
    // Sent two minutes ago, one minute before the deadline; the network confirms it now.
    await db.escrowTransaction.update({
      where: { id },
      data: { submittedAt: minutes(-2) },
    })
    await setOrder({ confirmationDeadlineAt: minutes(-1) })
    network({ txHash, ledger: L + 3 })
    released = true

    expect(await answer(await confirm(id), 200)).toMatchObject({
      orderState: "COMPLETED",
    })
  })

  it("a MONEY_MISMATCH (gross is not the order's amount): COMPLETED as the chain shows, no row, one alert, no hold", async () => {
    const { id, txHash } = await sent()
    network({ txHash, ledger: L + 3 })
    released = true
    vi.mocked(readTransactionEffects).mockResolvedValue(
      releaseEffects("1.2345677")
    )

    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "COMPLETED",
    })
    await answer(await confirm(id), 200)

    expect(await moneyOut()).toHaveLength(0)
    expect(await alerts()).toMatchObject([
      {
        errorCode: "MONEY_MISMATCH",
        metadata: expect.objectContaining({
          txHash,
          reason: "GROSS",
          hold: false,
        }),
      },
    ])
    expect((await stored()).holdAt).toBeNull()
  })

  it("a release that failed on the network: FAILED, nothing moves", async () => {
    const { id, txHash } = await sent()
    vi.mocked(findTransaction).mockImplementation(async (hashOf) =>
      hashOf === txHash
        ? sighting({ status: "FAILED", ledger: L + 3 })
        : sighting()
    )

    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "FAILED",
      orderState: "PAYMENT_MARKED",
    })
    expect(await moneyOut()).toHaveLength(0)
  })
})

describe("ESCROW_ALREADY_RELEASED (T018, FR-016): both paths end COMPLETED, money once", () => {
  const alreadyReleased = () =>
    tw.sendTransaction.mockRejectedValue(
      new EscrowServiceError({
        kind: "rejected",
        operation: "sendTransaction",
        code: "ESCROW_ALREADY_RELEASED",
        traceId: "t",
        status: 409,
      })
    )

  it("the send keeps it SUBMITTED with the code; our transaction landed → CONFIRMED and COMPLETED", async () => {
    alreadyReleased()
    const { id, txHash } = await sent()

    expect(await rowOf(id)).toMatchObject({
      status: "SUBMITTED",
      errorCode: "ESCROW_ALREADY_RELEASED",
    })
    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })

    network({ txHash, ledger: L + 3 })
    released = true
    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "COMPLETED",
    })
    await confirm(id)
    expect(stroopsOf(await moneyOut())).toBe(STROOPS)
    expect(await moneyOut()).toHaveLength(3)
  })

  it("another release landed (from the seller's wallet): adopted and COMPLETED; ours expires and changes nothing", async () => {
    alreadyReleased()
    const { id } = await sent()
    const walletHash = hash()
    const sellerAddress = order.sellerAddress
    vi.mocked(readLandedInvocation).mockImplementation(async (txHash) => {
      if (txHash !== walletHash) throw new Error("not found")
      return {
        successful: true,
        ledger: L + 2,
        applicationOrder: 1,
        call: {
          contractId,
          source: sellerAddress,
          functionName: "approve_and_release_milestones",
          args: [sellerAddress, PROTOCOL, [0]],
        },
      } as never
    })
    const event = (kind: string, payload: Record<string, unknown>) => ({
      kind,
      actor: null,
      ledgerSeq: L + 2,
      txHash: walletHash,
      ledgerClosedAt: new Date().toISOString(),
      payload,
    })
    tw.readEscrowEvents.mockResolvedValue(
      page([
        event("tw_ms_approve", { approver: sellerAddress }),
        event("tw_release", { releaseSigner: sellerAddress, amount: AMOUNT }),
      ])
    )
    released = true

    await parkOtherOrders()
    await tick()

    expect(await stored()).toMatchObject({ state: "COMPLETED", holdAt: null })
    const adopted = await db.escrowTransaction.findUniqueOrThrow({
      where: { txHash: walletHash },
    })
    expect(adopted).toMatchObject({
      action: "APPROVE_AND_RELEASE",
      status: "CONFIRMED",
      requestedById: null,
    })
    expect(
      await db.orderTransition.findFirst({
        where: { orderId: order.id, reason: "SELLER_CONFIRMATION" },
      })
    ).toMatchObject({ escrowTransactionId: adopted.id })
    expect(await rowOf(id)).toMatchObject({ status: "SUBMITTED" })

    // Our envelope never lands: EXPIRED after its maxTime, and nothing else changes.
    pastExpiry()
    await answer(await confirm(id), 200)
    expect(await rowOf(id)).toMatchObject({ status: "EXPIRED" })
    expect(await moneyOut()).toHaveLength(3)
    expect(stroopsOf(await moneyOut())).toBe(STROOPS)
    expect(await stored()).toMatchObject({ state: "COMPLETED" })
    expect(await alerts()).toHaveLength(0)
  })
})

/** The scheduler visits every due order of the shared database: only this one is left due. */
async function parkOtherOrders() {
  const { state, version } = await stored()
  const open = await db.escrowTransaction.findMany({
    where: { orderId: order.id, status: { in: ["BUILT", "SUBMITTED"] } },
    select: { id: true, status: true },
  })
  await parkOpenWork()
  await setOrder({ state, version, closedAt: null })
  for (const { id, status } of open) {
    await db.escrowTransaction.update({ where: { id }, data: { status } })
  }
}

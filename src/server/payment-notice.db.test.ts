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
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as confirmRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/confirm/route"
import { POST as submitRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/submit/route"
import { POST as evidenceRoute } from "@/app/api/orders/[id]/evidence/route"
import { POST as noticeRoute } from "@/app/api/orders/[id]/payment-notice/route"
import type { OrderState } from "@/domain/order"
import type { Escrow, Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import {
  createDispute,
  createEscrowTransaction,
  createEvidence,
  createOrder,
} from "@/lib/db/testing/records"
import { parkOpenWork } from "@/lib/db/testing/scheduler"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import type { NetworkSighting } from "@/lib/stellar-transaction"
import { EscrowServiceError } from "@/lib/trustless-work/errors"
import { calculateSettlement } from "@/domain/money"
import type { DecimalAmount } from "@/types"

import { liftHold } from "./hold"
import { raiseIntegrityAlert } from "./integrity"
import { confirmOpenSteps } from "./payment-notice"
import { newSchedulerMemory, runTick } from "./scheduler"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readLandedInvocation: vi.fn(),
  readTransactionEffects: vi.fn(),
  readTransactionSource: vi.fn(),
}))
const tw = {
  buildChangeMilestoneStatus: vi.fn(),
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

const ORIGIN = "http://localhost:3000"
const OPTIONS = { requestId: "notice-test" }
const LEDGER = 6425090
const minutes = (n: number) => new Date(Date.now() + n * 60_000)

let buyer: Person
let seller: Person
let stranger: Person
let arbiter: Person
let wallets: PlatformAddresses
let contractId: string
let order: Order
let escrow: Escrow
let sequence = 1000

async function person(keypair = Keypair.random()): Promise<Person> {
  const { session, token } = await createSession(keypair.publicKey())
  return { keypair, userId: session.userId, token }
}

/**
 * A real `change_milestone_status` envelope, as Trustless Work builds it: milestone 0 → status, by
 * `source` as service provider. `evidence` null leaves the field empty (Option::None).
 */
function noticeXdr({
  source = buyer.keypair.publicKey(),
  contract = contractId,
  evidence = null as string | null,
  status = "payment_marked",
  maxTime = Math.floor(Date.now() / 1000) + 300,
} = {}): string {
  const entry = (key: string, val: xdr.ScVal) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })
  const update = xdr.ScVal.scvMap([
    entry("milestone_index", nativeToScVal(0, { type: "u32" })),
    entry(
      "new_evidence",
      evidence === null
        ? xdr.ScVal.scvVoid()
        : nativeToScVal(evidence, { type: "string" })
    ),
    entry("new_status", nativeToScVal(status, { type: "string" })),
  ])
  sequence += 1
  return new TransactionBuilder(new Account(source, String(sequence)), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract,
        function: "change_milestone_status",
        args: [xdr.ScVal.scvVec([update]), new Address(source).toScVal()],
      })
    )
    .setTimebounds(0, maxTime)
    .build()
    .toXDR()
}

/** Trustless Work builds exactly what it was asked for. */
function buildsWhatIsAsked() {
  tw.buildChangeMilestoneStatus.mockImplementation(
    async (input: { signer: string; evidence?: string }) => ({
      unsignedXdr: noticeXdr({
        source: input.signer,
        evidence: input.evidence ?? null,
      }),
    })
  )
}

function signed(unsignedXdr: string, by = buyer.keypair): string {
  const transaction = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET)
  transaction.sign(by)
  return transaction.toXDR()
}

function post(path: string, who: Person | null, body?: unknown) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      ...(who && { cookie: `p2p_session=${who.token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const prepare = (who: Person | null = buyer, orderId = order.id) =>
  noticeRoute(post(`/api/orders/${orderId}/payment-notice`, who), {
    params: Promise.resolve({ id: orderId }),
  })

const submit = (txId: string, signedXdr: string, who = buyer) =>
  submitRoute(post("/x", who, { signedXdr }), {
    params: Promise.resolve({ id: order.id, txId }),
  })

const confirm = (txId: string, who = buyer) =>
  confirmRoute(post("/x", who), {
    params: Promise.resolve({ id: order.id, txId }),
  })

async function answer(response: Response, status: number) {
  const body = (await response.json()) as Record<string, unknown>
  expect({ status: response.status, body }).toMatchObject({ status })
  return body
}

/** The notice, prepared by the buyer: its row id and unsigned XDR. */
async function prepared(): Promise<{ id: string; unsignedXdr: string }> {
  const body = await answer(await prepare(), 200)
  return { id: String(body.id), unsignedXdr: String(body.unsignedXdr) }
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
const landed = () =>
  sighting({ status: "SUCCESS", ledger: LEDGER, closedAt: new Date() })

const stored = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const notices = () =>
  db.escrowTransaction.findMany({
    where: { orderId: order.id, action: "MARK_PAID" },
  })
const setOrder = (data: Parameters<typeof db.order.update>[0]["data"]) =>
  db.order.update({ where: { id: order.id }, data })
const hold = () =>
  raiseIntegrityAlert(
    order.id,
    "PLATFORM_KEY_OUTSIDE_APP",
    { txHash: randomBytes(32).toString("hex") },
    { hold: true, requestId: "test" }
  )

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  wallets = {
    platform: Keypair.random().publicKey(),
    settlementResolver: Keypair.random().publicKey(),
    admin: Keypair.random().publicKey(),
    arbiter: Keypair.random().publicKey(),
  } as PlatformAddresses
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(
    wallets
  )
  buyer = await person()
  seller = await person()
  stranger = await person()
  arbiter = await person(Keypair.fromPublicKey(wallets.arbiter))
  contractId = StrKey.encodeContract(randomBytes(32))
  order = await createOrder({
    state: "IN_CUSTODY",
    buyerId: buyer.userId,
    buyerAddress: buyer.keypair.publicKey(),
    sellerId: seller.userId,
    sellerAddress: seller.keypair.publicKey(),
    paymentDeadlineAt: minutes(30),
  })
  escrow = await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })
  buildsWhatIsAsked()
  tw.sendTransaction.mockResolvedValue({
    result: "submitted",
    txHash: "x",
    ledger: LEDGER,
  })
  vi.mocked(findTransaction).mockResolvedValue(sighting())
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(tw)) mock.mockReset()
  vi.mocked(findTransaction).mockReset()
})

describe("preparing the notice (T009, FR-006, FR-007, FR-034)", () => {
  it("builds the buyer's change-milestone-status 0 → payment_marked and stores it BUILT", async () => {
    const body = await answer(await prepare(), 200)

    expect(tw.buildChangeMilestoneStatus).toHaveBeenCalledExactlyOnceWith({
      contractId,
      signer: buyer.keypair.publicKey(),
      status: "payment_marked",
    })
    const [row] = await notices()
    expect(body).toEqual({
      id: row.id,
      action: "MARK_PAID",
      unsignedXdr: row.unsignedXdr,
      txHash: row.txHash,
      expiresAt: row.expiresAt.toISOString(),
    })
    expect(row).toMatchObject({
      status: "BUILT",
      signerRole: "BUYER",
      signerAddress: buyer.keypair.publicKey(),
      requestedById: buyer.userId,
      contractId,
      escrowId: escrow.id,
    })
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
  })

  it("puts on-chain only the opaque id of the buyer's latest receipt", async () => {
    await createEvidence(order, { createdAt: minutes(-3) })
    const latest = await createEvidence(order, {
      kind: "BANK_REFERENCE",
      storageKey: null,
      fileName: null,
      mimeType: null,
      sizeBytes: null,
      sha256: null,
      textCiphertext: "v1.a.b.c",
      createdAt: minutes(-2),
    })
    // Newer, but not the buyer's receipt: a dispute file, and the seller's evidence.
    const dispute = await createDispute(order)
    await createEvidence(order, {
      context: "DISPUTE",
      disputeId: dispute.id,
      createdAt: minutes(-1),
    })
    await createEvidence(order, {
      submittedById: seller.userId,
      createdAt: minutes(-1),
    })

    await answer(await prepare(), 200)

    expect(tw.buildChangeMilestoneStatus).toHaveBeenCalledWith(
      expect.objectContaining({ evidence: `p2p-evidence:${latest.id}` })
    )
  })

  it("returns the same build while it names the latest receipt", async () => {
    await createEvidence(order)
    const first = await prepared()

    const second = await prepared()

    expect(second).toEqual(first)
    expect(tw.buildChangeMilestoneStatus).toHaveBeenCalledOnce()
    expect(await notices()).toHaveLength(1)
  })

  it("builds again after a newer receipt; the older build is left to the network", async () => {
    // Prepared, refused in the wallet, then a receipt added (User Story 2, scenario 2).
    const first = await prepared()
    const receipt = await createEvidence(order)

    const second = await prepared()

    expect(second.id).not.toBe(first.id)
    expect(tw.buildChangeMilestoneStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ evidence: `p2p-evidence:${receipt.id}` })
    )
    expect(
      (await notices()).map(({ id, status }) => [id, status]).sort()
    ).toEqual(
      [
        [first.id, "BUILT"],
        [second.id, "BUILT"],
      ].sort()
    )
    // Asked again with the same receipt: the new build.
    expect((await prepared()).id).toBe(second.id)
  })

  it("two tabs at once store one build and both get it", async () => {
    const [a, b] = await Promise.all([prepare(), prepare()])
    const [first, second] = [await answer(a, 200), await answer(b, 200)]

    expect(second.id).toBe(first.id)
    expect(await notices()).toHaveLength(1)
  })

  it.each([
    ["the seller", () => seller, 403, "ACTOR_NOT_ALLOWED"],
    ["a stranger", () => stranger, 404, "ORDER_NOT_FOUND"],
    ["the arbiter", () => arbiter, 404, "ORDER_NOT_FOUND"],
  ] as const)("refuses %s before any build", async (_, who, status, code) => {
    expect(await answer(await prepare(who()), status)).toMatchObject({
      code,
    })
    expect(tw.buildChangeMilestoneStatus).not.toHaveBeenCalled()
    expect(await notices()).toHaveLength(0)
  })

  it("refuses without a session", async () => {
    expect((await prepare(null)).status).toBe(401)
  })

  it.each<OrderState>([
    "CREATED",
    "PAYMENT_MARKED",
    "IN_DISPUTE",
    "COMPLETED",
    "CANCELLED",
  ])("refuses in %s with ORDER_STATE_NOT_ALLOWED", async (state) => {
    await setOrder({ state, confirmationDeadlineAt: minutes(60) })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "ORDER_STATE_NOT_ALLOWED",
    })
    expect(tw.buildChangeMilestoneStatus).not.toHaveBeenCalled()
  })

  it("refuses after the payment deadline (DEADLINE_PASSED)", async () => {
    await setOrder({ paymentDeadlineAt: minutes(-1) })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "DEADLINE_PASSED",
    })
    expect(tw.buildChangeMilestoneStatus).not.toHaveBeenCalled()
  })

  it("refuses a held order (ORDER_ON_HOLD)", async () => {
    await hold()

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "ORDER_ON_HOLD",
    })
    expect(tw.buildChangeMilestoneStatus).not.toHaveBeenCalled()
  })

  it("stores nothing when the deadline passes while Trustless Work builds", async () => {
    tw.buildChangeMilestoneStatus.mockImplementation(async (input) => {
      await setOrder({ paymentDeadlineAt: minutes(-1) })
      return { unsignedXdr: noticeXdr({ source: input.signer }) }
    })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "DEADLINE_PASSED",
    })
    expect(await notices()).toHaveLength(0)
  })

  it("stores nothing when a hold is placed while Trustless Work builds", async () => {
    tw.buildChangeMilestoneStatus.mockImplementation(async (input) => {
      await hold()
      return { unsignedXdr: noticeXdr({ source: input.signer }) }
    })

    expect(await answer(await prepare(), 409)).toMatchObject({
      code: "ORDER_ON_HOLD",
    })
    expect(await notices()).toHaveLength(0)
  })

  it("answers 503 when Trustless Work does not build", async () => {
    tw.buildChangeMilestoneStatus.mockRejectedValue(
      new EscrowServiceError({
        kind: "unavailable",
        operation: "buildChangeMilestoneStatus",
        code: null,
      })
    )

    expect(await answer(await prepare(), 503)).toMatchObject({
      code: "ESCROW_UNAVAILABLE",
    })
    expect(await notices()).toHaveLength(0)
  })

  it.each([
    ["another evidence", () => noticeXdr({ evidence: "p2p-evidence:other" })],
    [
      "another contract",
      () => noticeXdr({ contract: StrKey.encodeContract(randomBytes(32)) }),
    ],
    ["another status", () => noticeXdr({ status: "released" })],
  ])(
    "never stores a build with %s than the one asked for: 503 and an alert",
    async (_, xdrOf) => {
      tw.buildChangeMilestoneStatus.mockImplementation(async () => ({
        unsignedXdr: xdrOf(),
      }))

      expect(await answer(await prepare(), 503)).toMatchObject({
        code: "ESCROW_UNAVAILABLE",
      })
      expect(await notices()).toHaveLength(0)
      const alerts = vi
        .mocked(console.error)
        .mock.calls.map(([line]) => JSON.parse(String(line)))
        .filter(({ event }) => event === "payment_notice.build_mismatch")
      expect(alerts).toMatchObject([{ alert: true, orderId: order.id }])
    }
  )
})

describe("submitting and confirming the notice (T010, T013, FR-009, FR-031)", () => {
  it("relays the signed notice once; confirmed, the order is PAYMENT_MARKED with 60 minutes from then", async () => {
    const { id, unsignedXdr } = await prepared()
    const xdrSigned = signed(unsignedXdr)

    await answer(await submit(id, xdrSigned), 202)
    expect(tw.sendTransaction).toHaveBeenCalledExactlyOnceWith(xdrSigned)
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })

    vi.mocked(findTransaction).mockResolvedValue(landed())
    const before = Date.now()
    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "PAYMENT_MARKED",
    })
    const after = Date.now()

    const { confirmationDeadlineAt } = await stored()
    const deadline = confirmationDeadlineAt?.getTime() ?? 0
    expect(deadline).toBeGreaterThanOrEqual(before + 60 * 60_000)
    expect(deadline).toBeLessThanOrEqual(after + 60 * 60_000)
    expect(
      await db.orderTransition.findMany({
        where: { orderId: order.id, reason: "PAYMENT_NOTICE" },
      })
    ).toMatchObject([
      {
        fromState: "IN_CUSTODY",
        toState: "PAYMENT_MARKED",
        escrowTransactionId: id,
      },
    ])
    // Confirmed again: idempotent, no second history entry.
    await answer(await confirm(id, seller), 200)
    expect(
      await db.orderTransition.count({
        where: { orderId: order.id, reason: "PAYMENT_NOTICE" },
      })
    ).toBe(1)
  })

  it("two tabs sending at once relay it once", async () => {
    const { id, unsignedXdr } = await prepared()
    const xdrSigned = signed(unsignedXdr)

    const statuses = (
      await Promise.all([submit(id, xdrSigned), submit(id, xdrSigned)])
    ).map((response) => response.status)

    expect(statuses.sort()).toEqual([202, 409])
    expect(tw.sendTransaction).toHaveBeenCalledOnce()
  })

  it("signed before the deadline and confirmed after it, the notice counts", async () => {
    const { id, unsignedXdr } = await prepared()
    await answer(await submit(id, signed(unsignedXdr)), 202)
    // The deadline falls between the send and its confirmation.
    const sentAt = (await notices())[0].submittedAt?.getTime() ?? 0
    await setOrder({ paymentDeadlineAt: new Date(sentAt + 1) })
    await new Promise((resolve) => setTimeout(resolve, 5))

    vi.mocked(findTransaction).mockResolvedValue(landed())
    await answer(await confirm(id), 200)

    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })
  })

  it("a send after the deadline is refused before the network", async () => {
    const { id, unsignedXdr } = await prepared()
    await setOrder({ paymentDeadlineAt: minutes(-1) })

    expect(
      await answer(await submit(id, signed(unsignedXdr)), 409)
    ).toMatchObject({ code: "DEADLINE_PASSED" })
    expect(tw.sendTransaction).not.toHaveBeenCalled()
    expect((await notices())[0]).toMatchObject({ status: "BUILT" })
  })

  it("a send after a hold placed since the build is refused before the network", async () => {
    const { id, unsignedXdr } = await prepared()
    await hold()

    expect(
      await answer(await submit(id, signed(unsignedXdr)), 409)
    ).toMatchObject({ code: "ORDER_ON_HOLD" })
    expect(tw.sendTransaction).not.toHaveBeenCalled()
  })

  it("only the buyer sends it: the seller is refused", async () => {
    const { id, unsignedXdr } = await prepared()

    expect(
      await answer(await submit(id, signed(unsignedXdr), seller), 403)
    ).toMatchObject({ code: "ACTOR_NOT_ALLOWED" })
    expect(tw.sendTransaction).not.toHaveBeenCalled()
  })

  it("confirmed while held: CONFIRMED with its effect pending; applied once the hold is lifted", async () => {
    const { id, unsignedXdr } = await prepared()
    await answer(await submit(id, signed(unsignedXdr)), 202)
    await hold()

    vi.mocked(findTransaction).mockResolvedValue(landed())
    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "IN_CUSTODY",
    })

    await liftHold(order.id, { reason: "checked", requestId: "op" })
    await answer(await confirm(id), 200)
    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })
  })

  it("a failed notice ends FAILED and moves nothing", async () => {
    const { id, unsignedXdr } = await prepared()
    await answer(await submit(id, signed(unsignedXdr)), 202)

    vi.mocked(findTransaction).mockResolvedValue(
      sighting({ status: "FAILED", ledger: LEDGER, closedAt: new Date() })
    )
    expect(await answer(await confirm(id), 200)).toMatchObject({
      status: "FAILED",
      orderState: "IN_CUSTODY",
    })
  })
})

describe("a receipt without the signature (T011, FR-008)", () => {
  it("leaves the order IN_CUSTODY and creates no transaction", async () => {
    const response = await evidenceRoute(
      post(`/api/orders/${order.id}/evidence?context=PAYMENT_RECEIPT`, buyer, {
        kind: "BANK_REFERENCE",
        text: "e2e-mark-paid transfer 1234",
      }),
      { params: Promise.resolve({ id: order.id }) }
    )

    expect(response.status).toBe(201)
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", version: 0 })
    expect(
      await db.escrowTransaction.count({ where: { orderId: order.id } })
    ).toBe(0)
  })
})

describe("confirmOpenSteps for F-06 (T012, FR-035)", () => {
  /** The Horizon effects of the release of the order's 50: buyer net and both fees. */
  function releaseEffects() {
    const { net, protocolFee, platformFee } = calculateSettlement(
      "50" as DecimalAmount,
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
      credit(Keypair.random().publicKey(), protocolFee, 1),
      credit(wallets.platform, platformFee, 2),
      credit(buyer.keypair.publicKey(), net, 3),
    ] as unknown as Awaited<ReturnType<typeof readTransactionEffects>>
  }

  const submitted = (
    action: "MARK_PAID" | "APPROVE_AND_RELEASE",
    submittedAt: Date
  ) =>
    createEscrowTransaction(order, {
      action,
      status: "SUBMITTED",
      signerRole: action === "MARK_PAID" ? "BUYER" : "SELLER",
      signerAddress:
        action === "MARK_PAID"
          ? buyer.keypair.publicKey()
          : seller.keypair.publicKey(),
      requestedById: action === "MARK_PAID" ? buyer.userId : seller.userId,
      escrowId: escrow.id,
      contractId,
      submittedAt,
    })

  it("a notice that landed before the payment deadline ends PAYMENT_MARKED, though the deadline passed", async () => {
    const notice = await submitted("MARK_PAID", minutes(-5))
    await setOrder({ paymentDeadlineAt: minutes(-1) })
    vi.mocked(findTransaction).mockResolvedValue(landed())

    expect(
      await confirmOpenSteps(order.id, "MARK_PAID", OPTIONS)
    ).toMatchObject([{ id: notice.id, status: "CONFIRMED" }])
    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })
  })

  it("a notice not on the network yet stays SUBMITTED and moves nothing", async () => {
    await submitted("MARK_PAID", minutes(-5))
    await setOrder({ paymentDeadlineAt: minutes(-1) })

    expect(
      await confirmOpenSteps(order.id, "MARK_PAID", OPTIONS)
    ).toMatchObject([{ status: "SUBMITTED" }])
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
  })

  it("touches only the action asked for", async () => {
    await submitted("MARK_PAID", minutes(-5))
    vi.mocked(findTransaction).mockResolvedValue(landed())

    expect(
      await confirmOpenSteps(order.id, "APPROVE_AND_RELEASE", OPTIONS)
    ).toEqual([])
    expect(findTransaction).not.toHaveBeenCalled()
  })

  it("a CONFIRMED notice whose effect waited (a hold) is applied before the timeout acts", async () => {
    const notice = await submitted("MARK_PAID", minutes(-5))
    await hold()
    vi.mocked(findTransaction).mockResolvedValue(landed())
    await confirmOpenSteps(order.id, "MARK_PAID", OPTIONS)
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY" })
    await liftHold(order.id, { reason: "checked", requestId: "op" })
    await setOrder({ paymentDeadlineAt: minutes(-1) })
    vi.mocked(findTransaction).mockClear()

    expect(
      await confirmOpenSteps(order.id, "MARK_PAID", OPTIONS)
    ).toMatchObject([{ id: notice.id, status: "CONFIRMED" }])
    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })
    // Settled already: no network read, only its effect.
    expect(findTransaction).not.toHaveBeenCalled()
    // Applied: the next call has nothing left to do.
    expect(await confirmOpenSteps(order.id, "MARK_PAID", OPTIONS)).toEqual([])
  })

  it("a release that landed before the confirmation deadline ends COMPLETED, not IN_DISPUTE", async () => {
    await setOrder({
      state: "PAYMENT_MARKED",
      confirmationDeadlineAt: minutes(30),
    })
    const release = await submitted("APPROVE_AND_RELEASE", minutes(-5))
    await setOrder({ confirmationDeadlineAt: minutes(-1) })
    vi.mocked(findTransaction).mockResolvedValue(landed())
    vi.mocked(readTransactionEffects).mockResolvedValue(releaseEffects())
    tw.readOnChainEscrow.mockResolvedValue({
      released: true,
      milestones: [
        {
          approvals: {
            target: 1,
            approvalCount: 1,
            approvedBy: [seller.keypair.publicKey()],
          },
        },
      ],
    })

    expect(
      await confirmOpenSteps(order.id, "APPROVE_AND_RELEASE", OPTIONS)
    ).toMatchObject([
      { id: release.id, status: "CONFIRMED", orderState: "COMPLETED" },
    ])
    expect(await stored()).toMatchObject({ state: "COMPLETED" })
  })
})

describe("a confirmed notice with no page open (T010, FR-037)", () => {
  beforeEach(async () => {
    tw.readEscrowEvents.mockResolvedValue({
      data: [],
      hasMore: false,
      nextCursor: null,
    })
    tw.readEscrowDeposits.mockResolvedValue({
      data: [],
      hasMore: false,
      nextCursor: null,
    })
    // Nothing else of the shared database is due: the tick reaches this order.
    await parkOpenWork()
    await setOrder({
      state: "IN_CUSTODY",
      closedAt: null,
      paymentDeadlineAt: minutes(30),
    })
  })

  it("a CONFIRMED MARK_PAID with no transition is applied by a scheduler run", async () => {
    const notice = await createEscrowTransaction(order, {
      action: "MARK_PAID",
      status: "CONFIRMED",
      signerRole: "BUYER",
      signerAddress: buyer.keypair.publicKey(),
      requestedById: buyer.userId,
      escrowId: escrow.id,
      contractId,
      ledgerSeq: BigInt(LEDGER),
      submittedAt: minutes(-2),
      confirmedAt: minutes(-1),
    })

    await runTick({ requestId: "tick", memory: newSchedulerMemory() })

    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })
    expect(
      await db.orderTransition.findFirst({
        where: { orderId: order.id, escrowTransactionId: notice.id },
      })
    ).toMatchObject({ reason: "PAYMENT_NOTICE", toState: "PAYMENT_MARKED" })
  })

  it("an older build signed anyway: only one notice moves the order, the other raises no alert", async () => {
    const older = await prepared()
    await createEvidence(order)
    const newer = await prepared()
    await answer(await submit(newer.id, signed(newer.unsignedXdr)), 202)
    vi.mocked(findTransaction).mockResolvedValue(landed())
    await answer(await confirm(newer.id), 200)
    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })

    // Through the app it is refused before the network…
    expect(
      await answer(await submit(older.id, signed(older.unsignedXdr)), 409)
    ).toMatchObject({ code: "TRANSITION_NOT_ALLOWED" })
    expect(tw.sendTransaction).toHaveBeenCalledOnce()
    // …and sent from elsewhere it lands too: the scheduler settles it and moves nothing.
    await runTick({ requestId: "tick", memory: newSchedulerMemory() })

    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })
    expect(
      await db.escrowTransaction.findUniqueOrThrow({ where: { id: older.id } })
    ).toMatchObject({ status: "CONFIRMED" })
    expect(
      await db.orderTransition.findMany({
        where: { orderId: order.id, reason: "PAYMENT_NOTICE" },
      })
    ).toMatchObject([{ escrowTransactionId: newer.id }])
    expect(
      await db.auditLog.count({
        where: { action: "INTEGRITY_ALERT", entityId: order.id },
      })
    ).toBe(0)
  })

  it("a SUBMITTED notice that landed is confirmed and applied by a scheduler run", async () => {
    const { id, unsignedXdr } = await prepared()
    await answer(await submit(id, signed(unsignedXdr)), 202)
    vi.mocked(findTransaction).mockResolvedValue(landed())

    await runTick({ requestId: "tick", memory: newSchedulerMemory() })

    expect(await stored()).toMatchObject({ state: "PAYMENT_MARKED" })
    expect((await notices())[0]).toMatchObject({ status: "CONFIRMED" })
  })
})

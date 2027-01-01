import { randomBytes } from "node:crypto"

import { Asset, Keypair, Networks, StrKey } from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as depositGet } from "@/app/api/orders/[id]/deposit/route"
import { POST as confirmRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/confirm/route"
import { GET as orderGet } from "@/app/api/orders/[id]/route"
import type { EscrowTransaction, Order } from "@/generated/prisma/client"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import { encrypt } from "@/lib/encryption"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import { EscrowServiceError } from "@/lib/trustless-work/errors"
import type { StellarAccountAddress } from "@/types"

import { MAX_DEPOSIT_PAGES } from "./deposit-verification"
import { liftHold } from "./hold"
import { raiseIntegrityAlert } from "./integrity"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readTransactionEffects: vi.fn(),
}))
const tw = {
  readEscrow: vi.fn(),
  readOnChainEscrow: vi.fn(),
  readOnChainBalance: vi.fn(),
  readEscrowDeposits: vi.fn(),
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
const FUND_LEDGER = 6416200
const DETAILS = '{"iban":"e2e-verify-DE89370400440532013000"}'

let seller: Person
let buyer: Person
let issuer: string
let usdc: string
let contractId: string
let wallets: PlatformAddresses
let order: Order
let fund: EscrowTransaction

const address = () => Keypair.random().publicKey() as StellarAccountAddress

async function person(): Promise<Person> {
  const keypair = Keypair.random()
  const { session, token } = await createSession(keypair.publicKey())
  return { keypair, userId: session.userId, token }
}

function request(who: Person, method = "POST") {
  return new NextRequest("http://localhost:3000/api/orders/x", {
    method,
    headers: {
      origin: "http://localhost:3000",
      cookie: `p2p_session=${who.token}`,
    },
  })
}

const confirm = (who: Person = buyer) =>
  confirmRoute(request(who), {
    params: Promise.resolve({ id: order.id, txId: fund.id }),
  })
const status = (who: Person = seller) =>
  depositGet(request(who, "GET"), {
    params: Promise.resolve({ id: order.id }),
  })

async function answer(response: Response, expected = 200) {
  const text = await response.text()
  expect({ status: response.status, text }).toMatchObject({ status: expected })
  return JSON.parse(text) as Record<string, unknown>
}

const stored = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const failures = () =>
  db.auditLog.findMany({
    where: {
      entityType: "Order",
      entityId: order.id,
      errorCode: "DEPOSIT_CHECK_FAILED",
    },
    orderBy: { createdAt: "asc" },
  })

/** The on-chain escrow of escrow-integration §3 for the order of these tests. */
function onChain() {
  const sellerAddress = seller.keypair.publicKey()
  const buyerAddress = buyer.keypair.publicKey()
  return {
    contractId,
    engagementId: order.id,
    amount: AMOUNT,
    platformFee: 1,
    trustline: { address: usdc },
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
        approvals: { target: 1, approvalCount: 0, approvedBy: [] },
      },
    ],
    dispute: { isDisputed: false, resolved: false },
    released: false,
  }
}

function detail(change: Record<string, unknown> = {}) {
  return {
    escrow: {
      contractId,
      type: "single-release",
      contractVersion: "v2",
      status: "active",
      anomalies: [],
      amount: AMOUNT,
      balance: AMOUNT,
      asset: { contractId: usdc, decimals: 7 },
      lastLedgerSeq: FUND_LEDGER,
      snapshot: { engagementId: order.id },
      ...change,
    },
    deposits: [],
    depositsHasMore: false,
    depositsTotal: 0,
  }
}

const deposit = (from: string, amount: string, asset = usdc) => ({
  fromAddress: from,
  amount,
  txHash: randomBytes(32).toString("hex"),
  ledgerSeq: FUND_LEDGER,
  ledgerClosedAt: new Date().toISOString(),
  assetInfo: { contractId: asset },
})
const page = (data: unknown[], nextCursor: string | null = null) => ({
  data,
  hasMore: nextCursor !== null,
  nextCursor,
})

function twError(code: string | null, kind: EscrowServiceError["kind"]) {
  return new EscrowServiceError({ kind, operation: "readEscrow", code })
}

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  seller = await person()
  buyer = await person()
  issuer = Keypair.random().publicKey()
  usdc = new Asset("USDC", issuer).contractId(Networks.TESTNET)
  contractId = StrKey.encodeContract(randomBytes(32))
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
    assetAmount: AMOUNT,
    paymentWindowMinutes: 30,
    depositDeadlineAt: new Date(Date.now() + 10 * 60_000),
    paymentDetailsCiphertext: encrypt(DETAILS, {
      table: "Order",
      field: "paymentDetails",
      ownerId: seller.keypair.publicKey(),
    }),
  })
  const escrow = await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })
  fund = await createEscrowTransaction(order, {
    action: "FUND",
    status: "CONFIRMED",
    escrowId: escrow.id,
    contractId,
    submittedAt: new Date(Date.now() - 60_000),
    confirmedAt: new Date(),
    ledgerSeq: FUND_LEDGER,
  })
  tw.readEscrow.mockImplementation(async () => detail())
  tw.readOnChainEscrow.mockImplementation(async () => onChain())
  tw.readOnChainBalance.mockResolvedValue(AMOUNT)
  tw.readEscrowDeposits.mockImplementation(async () =>
    page([deposit(seller.keypair.publicKey(), AMOUNT)])
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const mock of Object.values(tw)) mock.mockReset()
})

describe("the fund effect (recheckDeposit)", () => {
  it("passes: IN_CUSTODY once, through moveOrder, and the payment window starts then", async () => {
    const before = Date.now()
    const body = await answer(await confirm())

    expect(body).toMatchObject({
      id: fund.id,
      status: "CONFIRMED",
      orderState: "IN_CUSTODY",
      check: { result: "pass", reason: null },
    })
    const moved = await stored()
    expect(moved).toMatchObject({ state: "IN_CUSTODY", version: 1 })
    const window = (moved.paymentDeadlineAt?.getTime() ?? 0) - before
    expect(window).toBeGreaterThanOrEqual(30 * 60_000)
    expect(window).toBeLessThan(31 * 60_000)
    expect(
      await db.orderTransition.findMany({ where: { orderId: order.id } })
    ).toMatchObject([
      {
        toState: "IN_CUSTODY",
        reason: "DEPOSIT_VERIFIED",
        actorRole: "SELLER",
        actorId: seller.userId,
        escrowTransactionId: fund.id,
      },
    ])
    expect(await failures()).toEqual([])
  })

  it("simultaneous confirmations move it once", async () => {
    const answers = await Promise.all([confirm(), confirm(), confirm(seller)])
    for (const response of answers) {
      expect(await answer(response)).toMatchObject({ orderState: "IN_CUSTODY" })
    }
    expect(await stored()).toMatchObject({ state: "IN_CUSTODY", version: 1 })
    expect(
      await db.orderTransition.count({ where: { orderId: order.id } })
    ).toBe(1)
  })

  it("a fund sent before the deadline and confirmed after it enters custody", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: new Date(Date.now() - 30_000) },
    })

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
  })

  it("a cancelled order never enters custody", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { state: "CANCELLED" },
    })

    expect(await answer(await confirm())).toMatchObject({
      orderState: "CANCELLED",
      check: null,
    })
    expect(tw.readOnChainEscrow).not.toHaveBeenCalled()
  })

  it("an order settling a cancellation never enters custody, but its deposit is recorded (#77: Σ in = Σ out)", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { settlementIntent: "SELLER_CANCELLATION" },
    })

    expect(await answer(await confirm())).toMatchObject({
      orderState: "CREATED",
    })
    expect(await stored()).toMatchObject({ state: "CREATED", version: 0 })
    expect(
      await db.moneyMovement.findMany({ where: { orderId: order.id } })
    ).toMatchObject([
      { kind: "DEPOSIT", fromAddress: seller.keypair.publicKey() },
    ])
  })

  it.each<[string, () => void, string]>([
    [
      "not indexed yet (404)",
      () =>
        tw.readEscrow.mockRejectedValue(
          twError("ESCROW_NOT_FOUND", "rejected")
        ),
      "NOT_INDEXED",
    ],
    [
      "an indexer behind the fund ledger",
      () =>
        tw.readEscrow.mockResolvedValue(
          detail({ lastLedgerSeq: FUND_LEDGER - 1 })
        ),
      "NOT_INDEXED",
    ],
    [
      "the chain unreadable",
      () =>
        tw.readOnChainEscrow.mockRejectedValue(twError(null, "unavailable")),
      "UNREADABLE",
    ],
    [
      "the read-model down",
      () => tw.readEscrow.mockRejectedValue(twError(null, "timeout")),
      "UNREADABLE",
    ],
    [
      "a short chain balance (from escrow-balances)",
      () => tw.readOnChainBalance.mockResolvedValue("1.2345677"),
      "BALANCE_SHORT",
    ],
  ])(
    "%s: pending, nothing recorded, and it passes once it catches up",
    async (_, lag, reason) => {
      lag()
      expect(await answer(await confirm())).toMatchObject({
        orderState: "CREATED",
        check: { result: "pending", reason },
      })
      expect(await failures()).toEqual([])

      tw.readEscrow.mockImplementation(async () => detail())
      tw.readOnChainEscrow.mockImplementation(async () => onChain())
      tw.readOnChainBalance.mockResolvedValue(AMOUNT)
      expect(await answer(await confirm())).toMatchObject({
        orderState: "IN_CUSTODY",
      })
    }
  )

  it("failed: audited once per fund and reason, the order stays CREATED", async () => {
    tw.readEscrow.mockResolvedValue(detail({ anomalies: [{ code: "X" }] }))

    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await answer(await confirm())).toMatchObject({
        orderState: "CREATED",
        check: { result: "failed", reason: "ANOMALIES" },
      })
    }
    expect(await failures()).toMatchObject([
      {
        action: "deposit.check",
        outcome: "REJECTED",
        actorRole: "PLATFORM",
        metadata: { reason: "ANOMALIES", fundTransactionId: fund.id },
      },
    ])

    tw.readEscrow.mockImplementation(async () => detail())
    tw.readOnChainEscrow.mockResolvedValue({ ...onChain(), released: true })
    await confirm()
    expect((await failures()).map(({ metadata }) => metadata)).toEqual([
      { reason: "ANOMALIES", fundTransactionId: fund.id },
      { reason: "DISPUTED_OR_RELEASED", fundTransactionId: fund.id },
    ])
    expect(await stored()).toMatchObject({ state: "CREATED", version: 0 })
  })

  it("failed: the operator is alerted once per fund and reason, as it is audited", async () => {
    const alerts = () =>
      vi
        .mocked(console.warn)
        .mock.calls.map(([line]) => JSON.parse(String(line)))
        .filter(({ event, alert }) => event === "deposit.check_failed" && alert)
    tw.readEscrow.mockResolvedValue(detail({ anomalies: [{ code: "X" }] }))

    for (let attempt = 0; attempt < 3; attempt += 1) await confirm()
    expect(alerts()).toMatchObject([
      { orderId: order.id, reason: "ANOMALIES", alert: true },
    ])

    tw.readEscrow.mockImplementation(async () => detail())
    tw.readOnChainEscrow.mockResolvedValue({ ...onChain(), released: true })
    await confirm()
    await confirm()
    expect(alerts().map(({ reason }) => reason)).toEqual([
      "ANOMALIES",
      "DISPUTED_OR_RELEASED",
    ])
  })

  it("platform wallets changed while the deposit is open: a correct escrow fails CONFIG_MISMATCH", async () => {
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue({
      ...wallets,
      admin: address(),
    })

    expect(await answer(await confirm())).toMatchObject({
      check: { result: "failed", reason: "CONFIG_MISMATCH" },
      orderState: "CREATED",
    })
    expect(await failures()).toHaveLength(1)
  })

  it("reads every deposit page", async () => {
    tw.readEscrowDeposits
      .mockResolvedValueOnce(page([deposit(address(), "5")], "c1"))
      .mockResolvedValueOnce(
        page([deposit(seller.keypair.publicKey(), AMOUNT)])
      )

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
    expect(tw.readEscrowDeposits).toHaveBeenNthCalledWith(2, contractId, "c1")
  })

  it("stops paging as soon as the seller's deposits cover the amount", async () => {
    tw.readEscrowDeposits.mockImplementation(async () =>
      page([deposit(seller.keypair.publicKey(), AMOUNT)], "more")
    )

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
      check: { result: "pass", reason: null },
    })
    expect(tw.readEscrowDeposits).toHaveBeenCalledTimes(1)
  })

  it("a funded order behind pages of dust passes: dust cannot stop it", async () => {
    tw.readEscrowDeposits
      .mockResolvedValueOnce(page([deposit(address(), "0.0000001")], "c1"))
      .mockResolvedValueOnce(page([deposit(address(), "0.0000001")], "c2"))
      .mockResolvedValueOnce(
        page([deposit(seller.keypair.publicKey(), AMOUNT)], "c3")
      )
      .mockResolvedValue(page([deposit(address(), "0.0000001")], "more"))

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
    expect(tw.readEscrowDeposits).toHaveBeenCalledTimes(3)
  })

  it("short in every page up to the bound: pending DEPOSITS_TRUNCATED, logged as a warning", async () => {
    tw.readEscrowDeposits.mockImplementation(async () =>
      page([deposit(address(), "0.0000001")], "more")
    )

    expect(await answer(await confirm())).toMatchObject({
      orderState: "CREATED",
      check: { result: "pending", reason: "DEPOSITS_TRUNCATED" },
    })
    expect(tw.readEscrowDeposits).toHaveBeenCalledTimes(MAX_DEPOSIT_PAGES)
    expect(
      vi
        .mocked(console.warn)
        .mock.calls.some(([line]) =>
          String(line).includes('"reason":"DEPOSITS_TRUNCATED"')
        )
    ).toBe(true)
    expect(await failures()).toEqual([])
  })

  it("a third party funding the whole balance counts nothing", async () => {
    tw.readEscrowDeposits.mockResolvedValue(page([deposit(address(), AMOUNT)]))

    expect(await answer(await confirm())).toMatchObject({
      orderState: "CREATED",
      check: { result: "pending", reason: "SELLER_DEPOSITS_SHORT" },
    })
  })

  it("third-party dust and other tokens block nothing", async () => {
    tw.readOnChainBalance.mockResolvedValue("1.2345679")
    tw.readEscrowDeposits.mockResolvedValue(
      page([
        deposit(address(), "0.0000001"),
        deposit(address(), "0.000000000000000001", contractId),
        deposit(seller.keypair.publicKey(), AMOUNT),
      ])
    )

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
  })
})

describe("GET deposit", () => {
  it("fills check and the transaction's check; once in custody, the step ends", async () => {
    tw.readEscrow.mockRejectedValue(twError("ESCROW_NOT_FOUND", "rejected"))
    const waiting = await answer(await status())
    expect(waiting).toMatchObject({
      step: "VERIFY",
      check: { result: "pending", reason: "NOT_INDEXED" },
      transaction: {
        id: fund.id,
        orderState: "CREATED",
        check: { result: "pending", reason: "NOT_INDEXED" },
      },
    })

    tw.readEscrow.mockImplementation(async () => detail())
    expect(await answer(await status(buyer))).toMatchObject({
      step: null,
      check: { result: "pass", reason: null },
      transaction: { orderState: "IN_CUSTODY" },
    })
  })
})

describe("payment details and the way into custody (T033)", () => {
  it("no answer carries the payment details, before or after custody", async () => {
    const secretParts = [DETAILS, "e2e-verify-DE89370400440532013000"]
    const answers: string[] = []
    const read = async (response: Response) =>
      answers.push(await response.clone().text())
    const orderOf = (who: Person) =>
      orderGet(request(who, "GET"), {
        params: Promise.resolve({ id: order.id }),
      })

    tw.readEscrow.mockRejectedValue(twError("ESCROW_NOT_FOUND", "rejected"))
    for (const who of [buyer, seller]) {
      await read(await orderOf(who))
      await read(await status(who))
    }
    await read(await confirm())
    tw.readEscrow.mockImplementation(async () => detail())
    await read(await confirm())
    expect((await stored()).state).toBe("IN_CUSTODY")
    for (const who of [buyer, seller]) {
      await read(await orderOf(who))
      await read(await status(who))
    }

    for (const text of answers) {
      for (const part of [
        ...secretParts,
        order.paymentDetailsCiphertext,
        "paymentDetails",
      ]) {
        expect(text).not.toContain(part)
      }
    }
  })
})

describe("DEPOSIT rows with the verifying move (#57, FR-015, FR-028)", () => {
  const hash = () => randomBytes(32).toString("hex")
  const entry = (
    from: string,
    amount: string,
    ledger: number,
    txHash = hash(),
    asset = usdc
  ) => ({
    fromAddress: from,
    amount,
    txHash,
    ledgerSeq: ledger,
    ledgerClosedAt: "2026-12-24T09:28:09.000Z",
    assetInfo: { contractId: asset },
  })
  const movements = () =>
    db.moneyMovement.findMany({
      where: { orderId: order.id },
      orderBy: { amount: "desc" },
    })

  it("the seller's and a third party's deposits of the order's asset are rows; a foreign token never", async () => {
    const sellerTx = entry(seller.keypair.publicKey(), AMOUNT, 300)
    const stranger = address()
    tw.readEscrowDeposits.mockResolvedValue(
      page([
        entry(stranger, "1000", 302, hash(), contractId),
        entry(stranger, "0.1", 301),
        sellerTx,
      ])
    )

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
    const rows = await movements()
    expect(
      rows.map(
        ({ kind, amount, fromAddress, toAddress, assetCode, assetIssuer }) => ({
          kind,
          amount: amount.toFixed(7),
          fromAddress,
          toAddress,
          assetCode,
          assetIssuer,
        })
      )
    ).toEqual([
      {
        kind: "DEPOSIT",
        amount: AMOUNT,
        fromAddress: seller.keypair.publicKey(),
        toAddress: contractId,
        assetCode: "USDC",
        assetIssuer: issuer,
      },
      {
        kind: "DEPOSIT",
        amount: "0.1000000",
        fromAddress: stranger,
        toAddress: contractId,
        assetCode: "USDC",
        assetIssuer: issuer,
      },
    ])
    expect(rows[0]).toMatchObject({
      txHash: sellerTx.txHash,
      ledgerSeq: BigInt(300),
      occurredAt: new Date("2026-12-24T09:28:09.000Z"),
    })
  })

  it("a stranger's deposit of 0 cannot keep a funded order out of custody (CHECK amount > 0)", async () => {
    const sellerTx = entry(seller.keypair.publicKey(), AMOUNT, 300)
    tw.readEscrowDeposits.mockResolvedValue(
      page([entry(address(), "0", 301), sellerTx])
    )

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
    expect((await movements()).map(({ txHash }) => txHash)).toEqual([
      sellerTx.txHash,
    ])
  })

  it("a deposit no row can hold does not block custody, and is logged", async () => {
    const sellerTx = entry(seller.keypair.publicKey(), AMOUNT, 300)
    const huge = hash()
    tw.readEscrowDeposits.mockResolvedValue(
      page([
        entry(address(), "9999999999999", 301, huge),
        entry(address(), "9999999999999", 301, huge),
        sellerTx,
      ])
    )

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
    expect((await movements()).map(({ txHash }) => txHash)).toEqual([
      sellerTx.txHash,
    ])
    const logged = vi
      .mocked(console.warn)
      .mock.calls.map(([line]) => String(line))
      .find((line) => line.includes('"event":"money.deposits_left_out"'))
    expect(logged).toContain(huge)
    expect(logged).toContain('"reason":"OUT_OF_RANGE"')
  })

  it("confirmed again, also at the same moment: no second row", async () => {
    await Promise.all([confirm(), confirm(), confirm(seller)])
    await confirm()

    expect(await movements()).toHaveLength(1)
  })

  it("entries of one transaction are one row with their exact sum", async () => {
    const txHash = hash()
    tw.readEscrowDeposits.mockResolvedValue(
      page([
        entry(seller.keypair.publicKey(), "1.2", 300, txHash),
        entry(seller.keypair.publicKey(), "0.0345678", 300, txHash),
      ])
    )

    await confirm()
    expect((await movements()).map(({ amount }) => amount.toFixed(7))).toEqual([
      AMOUNT,
    ])
  })

  it("paging stopped once covered: the last ledger read is left for a later full read, never a partial sum", async () => {
    const dust = entry(address(), "0.0000001", 301)
    const sellerTx = entry(seller.keypair.publicKey(), AMOUNT, 300)
    tw.readEscrowDeposits.mockResolvedValueOnce(page([dust, sellerTx], "more"))

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
    expect(tw.readEscrowDeposits).toHaveBeenCalledTimes(1)
    expect((await movements()).map(({ txHash }) => txHash)).toEqual([
      dust.txHash,
    ])
  })
})

describe("a held order (#59, FR-023)", () => {
  const hold = () =>
    raiseIntegrityAlert(
      order.id,
      "PLATFORM_KEY_OUTSIDE_APP",
      { txHash: randomBytes(32).toString("hex") },
      { hold: true, requestId: "test-hold" }
    )
  const deposits = () =>
    db.moneyMovement.findMany({ where: { orderId: order.id } })

  it("a fund sent before the hold: confirmed and its deposit recorded, but the order does not move", async () => {
    await hold()

    expect(await answer(await confirm())).toMatchObject({
      status: "CONFIRMED",
      orderState: "CREATED",
    })
    expect(await stored()).toMatchObject({
      state: "CREATED",
      version: 0,
      holdCode: "PLATFORM_KEY_OUTSIDE_APP",
    })
    expect(await deposits()).toMatchObject([
      { kind: "DEPOSIT", fromAddress: seller.keypair.publicKey() },
    ])
    expect(
      await db.orderTransition.count({ where: { orderId: order.id } })
    ).toBe(0)
  })

  it("once the hold is lifted, the next check moves it with the fund's own time, adding no row", async () => {
    // The same trail at every read, as the chain gives it.
    tw.readEscrowDeposits.mockResolvedValue(
      page([deposit(seller.keypair.publicKey(), AMOUNT)])
    )
    await hold()
    await confirm()
    await liftHold(order.id, { reason: "e2e chain checked", requestId: "t" })
    // The deadline passed during the hold; the fund was sent before it.
    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: new Date(Date.now() - 30_000) },
    })

    expect(await answer(await confirm())).toMatchObject({
      orderState: "IN_CUSTODY",
    })
    expect(await deposits()).toHaveLength(1)
  })
})

describe("a Horizon outage cannot stop a deposit (FR-029)", () => {
  it("a FUND confirms and reaches IN_CUSTODY with the effects reader down, without calling it", async () => {
    await db.escrowTransaction.update({
      where: { id: fund.id },
      data: { status: "SUBMITTED", confirmedAt: null, ledgerSeq: null },
    })
    vi.mocked(findTransaction).mockResolvedValue({
      source: "rpc",
      status: "SUCCESS",
      ledger: FUND_LEDGER,
      closedAt: new Date(),
      latestLedgerCloseTime: new Date(),
      oldestLedgerCloseTime: new Date(Date.now() - 7 * 24 * 3600_000),
    })
    vi.mocked(readTransactionEffects).mockRejectedValue(
      new Error("horizon down")
    )

    expect(await answer(await confirm())).toMatchObject({
      status: "CONFIRMED",
      orderState: "IN_CUSTODY",
    })
    expect(readTransactionEffects).not.toHaveBeenCalled()
  })
})

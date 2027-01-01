import { randomBytes } from "node:crypto"

import {
  Account,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DepositCheck } from "@/domain/deposit-verification"
import { classifyOutsideAction } from "@/domain/outside-action"
import type { EscrowAction, OrderState } from "@/generated/prisma/enums"
import type { Order } from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import { serverEnv } from "@/lib/env/server"
import { findTransaction } from "@/lib/stellar-network"
import type { StellarAccountAddress } from "@/types"

import { cancelOrder } from "./cancellation"
import { prepareDeposit } from "./deposit"
import { recheckDeposit } from "./deposit-verification"
import { submitEscrowTransaction } from "./escrow-transactions"
import { confirmOpenSteps, preparePaymentNotice } from "./payment-notice"
import { hasSettlementKeys } from "./platform-signer"
import { prepareRelease } from "./release"
import { acceptSettlement } from "./settlement-intent"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readTransactionEffects: vi.fn(),
}))
const sendTransaction = vi.fn()
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => ({ sendTransaction })),
}))
vi.mock("./deposit-verification", () => ({ recheckDeposit: vi.fn() }))
vi.mock("./platform-signer", () => ({ hasSettlementKeys: vi.fn() }))
// A pause between the route's own checks and `acceptSettlement`, to land a step right there.
const pause = vi.hoisted(() => ({
  beforeAccept: null as (() => Promise<unknown>) | null,
}))
vi.mock("./settlement-intent", async (original) => {
  const actual = await original<typeof import("./settlement-intent")>()
  return {
    ...actual,
    acceptSettlement: async (
      ...args: Parameters<typeof actual.acceptSettlement>
    ) => {
      await pause.beforeAccept?.()
      return actual.acceptSettlement(...args)
    },
  }
})

const MINUTE = 60_000
const OPTIONS = { requestId: "e2e-cancel-order-db" }
const DECLARED = { declaration: { accepted: true, textVersion: "v1" } }

interface Person {
  readonly keypair: Keypair
  readonly session: AuthSession
}

let seller: Person
let buyer: Person
let order: Order
let now: Date
let sequence = 9000

async function person(): Promise<Person> {
  const keypair = Keypair.random()
  const { session } = await createSession(keypair.publicKey())
  return { keypair, session }
}

/** An order between the two people, in `state`, its deadline `deadlineIn` ms from `now`. */
async function orderIn(state: OrderState, deadlineIn = 10 * MINUTE) {
  const deadline = new Date(now.getTime() + deadlineIn)
  order = await createOrder({
    sellerId: seller.session.userId,
    sellerAddress: seller.keypair.publicKey(),
    buyerId: buyer.session.userId,
    buyerAddress: buyer.keypair.publicKey(),
    state,
    depositDeadlineAt: deadline,
    paymentDeadlineAt: state === "CREATED" ? null : deadline,
    confirmationDeadlineAt: state === "PAYMENT_MARKED" ? deadline : null,
  })
  // The order's amount was taken from the offer when it was accepted.
  await db.offer.update({
    where: { id: order.offerId },
    data: { availableAmount: "50" },
  })
  return order
}

function body(value: unknown): Request {
  return new Request("http://localhost:3000/api/orders/x/cancel", {
    method: "POST",
    body: typeof value === "string" ? value : JSON.stringify(value),
  })
}

const cancel = (who: Person, value: unknown = {}, at = now) =>
  cancelOrder(who.session, order.id, body(value), { ...OPTIONS, now: at })

const cancelAsBuyer = (at = now) => cancel(buyer, DECLARED, at)

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.catch((cause) => cause)
  if (!(error instanceof ApiError)) throw new Error(`Not refused: ${error}`)
  return `${error.status} ${error.code}`
}

const current = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const available = async () =>
  (
    await db.offer.findUniqueOrThrow({ where: { id: order.offerId } })
  ).availableAmount.toFixed()
const declarations = () =>
  db.cancellationDeclaration.findMany({ where: { orderId: order.id } })
const transitions = () =>
  db.orderTransition.findMany({ where: { orderId: order.id } })

/** Nothing of a cancellation was written. */
async function expectUntouched(state: OrderState) {
  expect(await current()).toMatchObject({
    state,
    settlementIntent: null,
    settlementIntentAt: null,
  })
  expect(await declarations()).toEqual([])
  expect(await transitions()).toEqual([])
  expect(await available()).toBe("50")
}

const withEscrow = () =>
  db.escrow.create({
    data: {
      orderId: order.id,
      contractId: `C${randomBytes(28).toString("hex").slice(0, 55).toUpperCase()}`,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })

/** Custody began in `ledgerSeq`: the proof's fund, with no deposit rows. */
async function custodyAtLedger(ledgerSeq: number) {
  const fund = await createEscrowTransaction(order, {
    action: "FUND",
    status: "CONFIRMED",
    signerRole: "SELLER",
    signerAddress: order.sellerAddress,
    submittedAt: now,
    confirmedAt: now,
    ledgerSeq,
  })
  await db.orderTransition.create({
    data: {
      orderId: order.id,
      sequence: 1,
      fromState: "CREATED",
      toState: "IN_CUSTODY",
      actorRole: "SELLER",
      actorId: order.sellerId,
      reason: "DEPOSIT_VERIFIED",
      escrowTransactionId: fund.id,
      requestId: "test",
    },
  })
}

/** A transaction built for `signer`, signed in their wallet, ready to send. */
async function signed(
  action: EscrowAction,
  signer: Person,
  role: "BUYER" | "SELLER"
) {
  sequence += 1
  const unsigned = new TransactionBuilder(
    new Account(signer.keypair.publicKey(), String(sequence)),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }
  )
    .addOperation(Operation.bumpSequence({ bumpTo: "0" }))
    .setTimebounds(0, Math.floor(Date.now() / 1000) + 300)
    .build()
  const transaction = await createEscrowTransaction(order, {
    action,
    status: "BUILT",
    signerRole: role,
    signerAddress: signer.keypair.publicKey(),
    requestedById: signer.session.userId,
    txHash: unsigned.hash().toString("hex"),
    unsignedXdr: unsigned.toXDR(),
    expiresAt: new Date(Date.now() + 300_000),
  })
  unsigned.sign(signer.keypair)
  return { transaction, signedXdr: unsigned.toXDR() }
}

const send = (who: Person, txId: string, signedXdr: string) =>
  submitEscrowTransaction(who.session, order.id, txId, signedXdr, OPTIONS)

const staggered = <T>(run: number, work: () => Promise<T>) =>
  new Promise((resolve) => setTimeout(resolve, (run % 2) * 20)).then(work)

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  now = new Date()
  seller = await person()
  buyer = await person()
  vi.mocked(hasSettlementKeys).mockReturnValue(true)
  vi.mocked(recheckDeposit).mockResolvedValue(null)
  vi.mocked(findTransaction).mockResolvedValue({
    source: "rpc",
    status: "NOT_FOUND",
    ledger: null,
    closedAt: null,
    latestLedgerCloseTime: new Date(Date.now() - MINUTE),
    oldestLedgerCloseTime: new Date(Date.now() - 24 * 60 * MINUTE),
  } as Awaited<ReturnType<typeof findTransaction>>)
  sendTransaction.mockResolvedValue({
    result: "submitted",
    txHash: "x",
    ledger: 6_600_000,
  })
})

afterEach(() => {
  pause.beforeAccept = null
  vi.restoreAllMocks()
  sendTransaction.mockReset()
  vi.mocked(findTransaction).mockReset()
  vi.mocked(recheckDeposit).mockReset()
})

describe("who may ask (FR-001, FR-009)", () => {
  it("anyone but a party: 404 before the body is read, even a broken one", async () => {
    await orderIn("CREATED")
    const stranger = await person()

    expect(await refusal(cancel(stranger, DECLARED))).toBe(
      "404 ORDER_NOT_FOUND"
    )
    expect(await refusal(cancel(stranger, "not json"))).toBe(
      "404 ORDER_NOT_FOUND"
    )
    expect(await refusal(cancel(stranger, { evil: true }))).toBe(
      "404 ORDER_NOT_FOUND"
    )
    await expectUntouched("CREATED")
  })

  it("the arbiter is no party: 404", async () => {
    await orderIn("IN_CUSTODY")
    const arbiter = await person()

    expect(
      await refusal(
        cancel({ ...arbiter, session: { ...arbiter.session, isArbiter: true } })
      )
    ).toBe("404 ORDER_NOT_FOUND")
  })

  it.each([
    ["another field", { reason: "x" }],
    ["a broken body", "{"],
    ["no body", ""],
  ])("a party with %s: 400, nothing written", async (_, value) => {
    await orderIn("CREATED")

    expect(await refusal(cancel(seller, value))).toBe("400 VALIDATION_FAILED")
    await expectUntouched("CREATED")
  })

  it("the seller never sends a declaration: 400, nothing written", async () => {
    await orderIn("CREATED")

    expect(await refusal(cancel(seller, DECLARED))).toBe(
      "400 VALIDATION_FAILED"
    )
    await expectUntouched("CREATED")
  })
})

describe("in CREATED with nothing that could land (T012, FR-005)", () => {
  it("the seller: CANCELLED at once, the seller in the history, the amount back, no declaration", async () => {
    await orderIn("CREATED")

    expect(await cancel(seller)).toEqual({
      state: "CANCELLED",
      isSettling: false,
    })

    expect(await current()).toMatchObject({
      state: "CANCELLED",
      settlementIntent: "SELLER_CANCELLATION",
      settlementIntentAt: now,
    })
    expect(await transitions()).toMatchObject([
      {
        fromState: "CREATED",
        toState: "CANCELLED",
        actorRole: "SELLER",
        actorId: seller.session.userId,
        reason: "SELLER_CANCELLATION",
        escrowTransactionId: null,
      },
    ])
    expect(await available()).toBe("100")
    expect(await declarations()).toEqual([])
    expect(
      await db.escrowTransaction.count({ where: { orderId: order.id } })
    ).toBe(0)
  })

  it("the buyer with the declaration: CANCELLED, the declaration with its version and time", async () => {
    await orderIn("CREATED")

    expect(await cancelAsBuyer()).toEqual({
      state: "CANCELLED",
      isSettling: false,
    })

    expect(await declarations()).toMatchObject([
      { buyerId: buyer.session.userId, textVersion: "v1", declaredAt: now },
    ])
    expect(await transitions()).toMatchObject([
      { actorRole: "BUYER", reason: "BUYER_CANCELLATION" },
    ])
    expect(await available()).toBe("100")
  })

  it.each([
    ["no declaration", {}],
    [
      "an unticked box",
      { declaration: { accepted: false, textVersion: "v1" } },
    ],
    ["another version", { declaration: { accepted: true, textVersion: "v0" } }],
  ])(
    "the buyer with %s: 409 DECLARATION_MISSING, nothing written (FR-002)",
    async (_, value) => {
      await orderIn("CREATED")

      expect(await refusal(cancel(buyer, value))).toBe(
        "409 DECLARATION_MISSING"
      )
      await expectUntouched("CREATED")
    }
  )

  it("a deposit build past its time bound cannot land: cancelled at once", async () => {
    await orderIn("CREATED")
    await createEscrowTransaction(order, {
      action: "DEPLOY",
      status: "BUILT",
      expiresAt: new Date(now.getTime() - 1),
    })

    expect(await cancel(seller)).toEqual({
      state: "CANCELLED",
      isSettling: false,
    })
  })
})

describe("in CREATED with something to wait for (T012, FR-006, FR-007)", () => {
  it.each([
    ["an escrow", async () => withEscrow()],
    [
      "a deploy confirmed, its escrow not recorded yet",
      () =>
        createEscrowTransaction(order, {
          action: "DEPLOY",
          status: "CONFIRMED",
        }),
    ],
    [
      "a deploy built and still alive",
      () =>
        createEscrowTransaction(order, { action: "DEPLOY", status: "BUILT" }),
    ],
    [
      "a fund built and still alive",
      () => createEscrowTransaction(order, { action: "FUND", status: "BUILT" }),
    ],
  ])(
    "%s: 202 settling, the state kept, the amount not back yet",
    async (_, given) => {
      await orderIn("CREATED")
      await given()

      expect(await cancel(seller)).toEqual({
        state: "CREATED",
        isSettling: true,
      })

      expect(await current()).toMatchObject({
        state: "CREATED",
        settlementIntent: "SELLER_CANCELLATION",
      })
      expect(await transitions()).toEqual([])
      expect(await available()).toBe("50")
    }
  )

  it("a fund sent: 409 TRANSACTION_IN_FLIGHT, after looking it up by hash (FR-004)", async () => {
    await orderIn("CREATED")
    const fund = await createEscrowTransaction(order, {
      action: "FUND",
      status: "SUBMITTED",
      submittedAt: now,
    })

    expect(await refusal(cancelAsBuyer())).toBe("409 TRANSACTION_IN_FLIGHT")

    expect(findTransaction).toHaveBeenCalledWith(fund.txHash, expect.any(Date))
    await expectUntouched("CREATED")
  })

  it.each([
    ["not judged yet", null],
    ["passed, not moved yet", { result: "pass", reason: null }],
    ["not indexed yet", { result: "pending", reason: "NOT_INDEXED" }],
  ] as const)(
    "a fund confirmed without its move, %s: 409 TRANSACTION_IN_FLIGHT (it may still give custody)",
    async (_, check: DepositCheck | null) => {
      await orderIn("CREATED")
      await withEscrow()
      await createEscrowTransaction(order, {
        action: "FUND",
        status: "CONFIRMED",
        submittedAt: now,
        confirmedAt: now,
      })
      vi.mocked(recheckDeposit).mockResolvedValue(check)

      expect(await refusal(cancelAsBuyer())).toBe("409 TRANSACTION_IN_FLIGHT")

      expect(recheckDeposit).toHaveBeenCalledWith(order.id, OPTIONS)
      await expectUntouched("CREATED")
    }
  )

  it.each([
    ["a partial deposit", { result: "pending", reason: "BALANCE_SHORT" }],
    ["a failed check", { result: "failed", reason: "CONFIG_MISMATCH" }],
  ] as const)(
    "a fund confirmed with %s never gives custody: accepted, 202, its balance returns",
    async (_, check: DepositCheck) => {
      await orderIn("CREATED")
      await withEscrow()
      await createEscrowTransaction(order, {
        action: "FUND",
        status: "CONFIRMED",
        submittedAt: now,
        confirmedAt: now,
      })
      vi.mocked(recheckDeposit).mockResolvedValue(check)

      expect(await cancelAsBuyer()).toEqual({
        state: "CREATED",
        isSettling: true,
      })
      expect((await current()).settlementIntent).toBe("BUYER_CANCELLATION")
    }
  )
})

describe("the same cancellation again (FR-011)", () => {
  it("while it settles: the same 202, one intent, one declaration, the first time kept", async () => {
    await orderIn("IN_CUSTODY")
    const first = await cancelAsBuyer()
    const later = new Date(now.getTime() + MINUTE)

    expect(await cancelAsBuyer(later)).toEqual(first)

    expect(first).toEqual({ state: "IN_CUSTODY", isSettling: true })
    expect((await current()).settlementIntentAt).toEqual(now)
    expect(await declarations()).toHaveLength(1)
  })

  it("once CANCELLED by the same person: the same 200, nothing new; the buyer still declares", async () => {
    await orderIn("CREATED")
    const first = await cancelAsBuyer()

    expect(await cancelAsBuyer(new Date(now.getTime() + 20 * MINUTE))).toEqual(
      first
    )
    expect(await refusal(cancel(buyer, {}))).toBe("409 DECLARATION_MISSING")

    expect(await transitions()).toHaveLength(1)
    expect(await declarations()).toHaveLength(1)
    expect(await available()).toBe("100")
  })

  it("the other party once it is CANCELLED: 409 TRANSITION_NOT_ALLOWED", async () => {
    await orderIn("CREATED")
    await cancel(seller)

    expect(await refusal(cancelAsBuyer())).toBe("409 TRANSITION_NOT_ALLOWED")
  })

  it("a stop between accepting and moving: asking again finishes it, once", async () => {
    await orderIn("CREATED")
    await acceptSettlement(
      order.id,
      "SELLER_CANCELLATION",
      {
        role: "seller",
        userId: seller.session.userId,
      },
      { ...OPTIONS, now }
    )
    expect(await available()).toBe("50")

    expect(await cancel(seller)).toEqual({
      state: "CANCELLED",
      isSettling: false,
    })

    expect(await transitions()).toHaveLength(1)
    expect(await available()).toBe("100")
  })
})

describe("refusals (FR-028, OD-B20, contract §1)", () => {
  it.each(["CREATED", "IN_CUSTODY"] as const)(
    "%s at the deadline: 409 DEADLINE_PASSED, nothing written",
    async (state) => {
      await orderIn(state, 0)

      expect(await refusal(cancelAsBuyer())).toBe("409 DEADLINE_PASSED")
      await expectUntouched(state)
    }
  )

  it("1 ms before the deadline: accepted", async () => {
    await orderIn("IN_CUSTODY", 1)

    expect(await cancelAsBuyer()).toEqual({
      state: "IN_CUSTODY",
      isSettling: true,
    })
  })

  it.each(["CREATED", "IN_CUSTODY"] as const)(
    "a held order in %s: 409 ORDER_ON_HOLD, nothing written",
    async (state) => {
      await orderIn(state)
      await db.order.update({
        where: { id: order.id },
        data: { holdAt: now, holdCode: "TEST" },
      })

      expect(await refusal(cancelAsBuyer())).toBe("409 ORDER_ON_HOLD")
      await expectUntouched(state)
    }
  )

  it.each(["PAYMENT_MARKED", "IN_DISPUTE", "COMPLETED", "CANCELLED"] as const)(
    "%s: 409 TRANSITION_NOT_ALLOWED for both, also without a declaration",
    async (state) => {
      await orderIn(state)

      expect(await refusal(cancelAsBuyer())).toBe("409 TRANSITION_NOT_ALLOWED")
      expect(await refusal(cancel(buyer, {}))).toBe(
        "409 TRANSITION_NOT_ALLOWED"
      )
      expect(await refusal(cancel(seller))).toBe("409 TRANSITION_NOT_ALLOWED")
    }
  )

  it("another settlement already accepted (a timeout): 409 SETTLEMENT_PENDING", async () => {
    await orderIn("CREATED", 0)
    await acceptSettlement(
      order.id,
      "DEPOSIT_TIMEOUT",
      { role: "platform" },
      {
        ...OPTIONS,
        now,
      }
    )
    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: new Date(now.getTime() + MINUTE) },
    })

    expect(await refusal(cancel(seller))).toBe("409 SETTLEMENT_PENDING")
  })
})

describe("in IN_CUSTODY (T016, T017, T019)", () => {
  it("the seller: 403 ACTOR_NOT_ALLOWED, nothing written (BR-11)", async () => {
    await orderIn("IN_CUSTODY")

    expect(await refusal(cancel(seller))).toBe("403 ACTOR_NOT_ALLOWED")
    await expectUntouched("IN_CUSTODY")
  })

  it("the buyer without the declaration: 409 DECLARATION_MISSING", async () => {
    await orderIn("IN_CUSTODY")

    expect(await refusal(cancel(buyer, {}))).toBe("409 DECLARATION_MISSING")
    await expectUntouched("IN_CUSTODY")
  })

  it("the buyer with it: 202, the intent and the declaration; the state kept; no funds moved", async () => {
    await orderIn("IN_CUSTODY")

    expect(await cancelAsBuyer()).toEqual({
      state: "IN_CUSTODY",
      isSettling: true,
    })

    expect(await current()).toMatchObject({
      state: "IN_CUSTODY",
      settlementIntent: "BUYER_CANCELLATION",
      settlementIntentAt: now,
    })
    expect(await declarations()).toHaveLength(1)
    expect(await transitions()).toEqual([])
    expect(await available()).toBe("50")
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it("without the platform keys: 503 SETTLEMENT_UNAVAILABLE, nothing written (FR-029)", async () => {
    await orderIn("IN_CUSTODY")
    vi.mocked(hasSettlementKeys).mockReturnValue(false)

    expect(await refusal(cancelAsBuyer())).toBe("503 SETTLEMENT_UNAVAILABLE")
    await expectUntouched("IN_CUSTODY")
  })

  it("without the keys in CREATED: still cancelled (nothing to return)", async () => {
    await orderIn("CREATED")
    vi.mocked(hasSettlementKeys).mockReturnValue(false)

    expect(await cancelAsBuyer()).toEqual({
      state: "CANCELLED",
      isSettling: false,
    })
  })

  it("a notice sent: 409 TRANSACTION_IN_FLIGHT, after looking it up by hash (FR-010)", async () => {
    await orderIn("IN_CUSTODY")
    const notice = await createEscrowTransaction(order, {
      action: "MARK_PAID",
      status: "SUBMITTED",
      signerRole: "BUYER",
      signerAddress: order.buyerAddress,
      submittedAt: now,
    })

    expect(await refusal(cancelAsBuyer())).toBe("409 TRANSACTION_IN_FLIGHT")

    expect(findTransaction).toHaveBeenCalledWith(
      notice.txHash,
      expect.any(Date)
    )
    await expectUntouched("IN_CUSTODY")
  })

  it("a notice confirmed in time without its move: confirmed first, it wins (409 TRANSITION_NOT_ALLOWED)", async () => {
    await orderIn("IN_CUSTODY")
    await createEscrowTransaction(order, {
      action: "MARK_PAID",
      status: "CONFIRMED",
      signerRole: "BUYER",
      signerAddress: order.buyerAddress,
      requestedById: buyer.session.userId,
      submittedAt: now,
      confirmedAt: now,
    })

    expect(await refusal(cancelAsBuyer())).toBe("409 TRANSITION_NOT_ALLOWED")

    expect(await current()).toMatchObject({
      state: "PAYMENT_MARKED",
      settlementIntent: null,
    })
    expect(await declarations()).toEqual([])
  })

  it("a notice confirmed whose move is refused for good (not the buyer's signature): it does not block", async () => {
    await orderIn("IN_CUSTODY")
    await createEscrowTransaction(order, {
      action: "MARK_PAID",
      status: "CONFIRMED",
      signerRole: "SELLER",
      requestedById: seller.session.userId,
      submittedAt: now,
      confirmedAt: now,
    })

    expect(await cancelAsBuyer()).toEqual({
      state: "IN_CUSTODY",
      isSettling: true,
    })
  })

  it("a notice confirmed that landed before custody began: it does not block", async () => {
    await orderIn("IN_CUSTODY")
    await custodyAtLedger(500)
    await createEscrowTransaction(order, {
      action: "MARK_PAID",
      status: "CONFIRMED",
      signerRole: "BUYER",
      signerAddress: order.buyerAddress,
      submittedAt: now,
      confirmedAt: now,
      ledgerSeq: 499,
    })

    expect(await cancelAsBuyer()).toEqual({
      state: "IN_CUSTODY",
      isSettling: true,
    })
  })

  it("a notice that lands between the route's checks and the lock: 409, nothing written, the notice moves the order", async () => {
    await orderIn("IN_CUSTODY")
    pause.beforeAccept = () =>
      createEscrowTransaction(order, {
        action: "MARK_PAID",
        status: "CONFIRMED",
        signerRole: "BUYER",
        signerAddress: order.buyerAddress,
        requestedById: buyer.session.userId,
        submittedAt: now,
        confirmedAt: now,
      })

    expect(await refusal(cancelAsBuyer())).toBe("409 TRANSACTION_IN_FLIGHT")
    await expectUntouched("IN_CUSTODY")

    pause.beforeAccept = null
    await confirmOpenSteps(order.id, "MARK_PAID", OPTIONS)
    expect(await current()).toMatchObject({
      state: "PAYMENT_MARKED",
      settlementIntent: null,
    })
  })
})

describe("the payment timeout and a notice confirmed without its move (FR-010, FR-025)", () => {
  const timeout = () =>
    acceptSettlement(
      order.id,
      "PAYMENT_TIMEOUT",
      { role: "platform" },
      { ...OPTIONS, now }
    )

  async function noticeSentAt(submittedAt: Date | null) {
    await createEscrowTransaction(order, {
      action: "MARK_PAID",
      status: "CONFIRMED",
      signerRole: "BUYER",
      signerAddress: order.buyerAddress,
      requestedById: submittedAt ? buyer.session.userId : null,
      submittedAt,
      confirmedAt: now,
    })
  }

  it("sent before the deadline: the timeout waits (409 TRANSACTION_IN_FLIGHT)", async () => {
    await orderIn("IN_CUSTODY", -MINUTE)
    await noticeSentAt(new Date(now.getTime() - 2 * MINUTE))

    expect(await refusal(timeout())).toBe("409 TRANSACTION_IN_FLIGHT")
    expect(await current()).toMatchObject({ settlementIntent: null })
  })

  it.each([
    ["sent after the deadline", () => new Date(now.getTime() - MINUTE / 2)],
    ["adopted with no send time, judged now, after the deadline", () => null],
  ])("%s: refused for good, the timeout is accepted", async (_, sentAt) => {
    await orderIn("IN_CUSTODY", -MINUTE)
    await noticeSentAt(sentAt())

    const accepted = await timeout()

    expect(accepted.isNew).toBe(true)
    expect(accepted.order.settlementIntent).toBe("PAYMENT_TIMEOUT")
  })
})

describe("while it settles, every other action is refused (T018, FR-011)", () => {
  it("in custody: the notice, the release, the seller's cancel, and a wallet notice is alerted without a hold", async () => {
    await orderIn("IN_CUSTODY")
    await cancelAsBuyer()

    expect(
      await refusal(preparePaymentNotice(buyer.session, order.id, OPTIONS))
    ).toBe("409 SETTLEMENT_PENDING")
    expect(
      await refusal(prepareRelease(seller.session, order.id, OPTIONS))
    ).toMatch(/^409 /)
    expect(await refusal(cancel(seller))).toBe("403 ACTOR_NOT_ALLOWED")

    const settling = await current()
    expect(
      classifyOutsideAction({
        effect: "MARK_PAID",
        signerAddress: settling.buyerAddress,
        order: settling,
        wallets: null,
        at: new Date(now.getTime() + MINUTE),
        verifiers: new Set(["MARK_PAID"]),
      })
    ).toEqual({ alert: "OUTSIDE_ACTION_NOT_ALLOWED", hold: false })
  })

  it("in CREATED: the deposit and the other party's cancel", async () => {
    // The escrow settings, as the deposit tests set them: the refusal is the settlement's, not theirs.
    const address = () => Keypair.random().publicKey() as StellarAccountAddress
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue({
      platform: address(),
      settlementResolver: address(),
      admin: address(),
      arbiter: address(),
    })
    await orderIn("CREATED")
    await withEscrow()
    await cancelAsBuyer()

    expect(
      await refusal(prepareDeposit(seller.session, order.id, OPTIONS))
    ).toBe("409 SETTLEMENT_PENDING")
    expect(await refusal(cancel(seller))).toBe("409 SETTLEMENT_PENDING")
  })
})

describe("at the same time, on the database (FR-008, T013)", () => {
  it("two requests of the buyer in CREATED, five times: both 200, one move, the amount back once", async () => {
    for (let run = 0; run < 5; run += 1) {
      await orderIn("CREATED")

      const answers = await Promise.all([cancelAsBuyer(), cancelAsBuyer()])

      expect(answers).toEqual([
        { state: "CANCELLED", isSettling: false },
        { state: "CANCELLED", isSettling: false },
      ])
      expect(await transitions()).toHaveLength(1)
      expect(await declarations()).toHaveLength(1)
      expect(await available()).toBe("100")
    }
  })

  it("both parties in CREATED, five times: one wins, the other 409, the amount back once", async () => {
    for (let run = 0; run < 5; run += 1) {
      await orderIn("CREATED")

      const [byBuyer, bySeller] = await Promise.allSettled([
        staggered(run, () => cancelAsBuyer()),
        cancel(seller),
      ])

      const moves = await transitions()
      expect(moves).toHaveLength(1)
      const winner = moves[0].reason
      const loser = winner === "BUYER_CANCELLATION" ? bySeller : byBuyer
      expect(
        winner === "BUYER_CANCELLATION" ? byBuyer : bySeller
      ).toMatchObject({
        status: "fulfilled",
        value: { state: "CANCELLED", isSettling: false },
      })
      expect(loser).toMatchObject({ status: "rejected" })
      expect(["SETTLEMENT_PENDING", "TRANSITION_NOT_ALLOWED"]).toContain(
        (loser as PromiseRejectedResult).reason.code
      )
      expect(await declarations()).toHaveLength(
        winner === "BUYER_CANCELLATION" ? 1 : 0
      )
      expect(await available()).toBe("100")
    }
  })

  it("cancel against the seller's deposit send, ten times: exactly one wins each time", async () => {
    for (let run = 0; run < 10; run += 1) {
      await orderIn("CREATED")
      const { transaction, signedXdr } = await signed("FUND", seller, "SELLER")
      sendTransaction.mockClear()

      const [cancelled, sent] = await Promise.allSettled([
        staggered(run, () => cancelAsBuyer()),
        send(seller, transaction.id, signedXdr),
      ])

      const { status } = await db.escrowTransaction.findUniqueOrThrow({
        where: { id: transaction.id },
      })
      const settling = await current()
      if (cancelled.status === "fulfilled") {
        // The live build keeps it settling: the platform waits until it cannot land.
        expect(cancelled.value).toEqual({ state: "CREATED", isSettling: true })
        expect(sent).toMatchObject({
          status: "rejected",
          reason: { code: "SETTLEMENT_PENDING" },
        })
        expect(status).toBe("BUILT")
        expect(sendTransaction).not.toHaveBeenCalled()
        expect(settling.settlementIntent).toBe("BUYER_CANCELLATION")
      } else {
        expect(cancelled.reason).toMatchObject({
          code: "TRANSACTION_IN_FLIGHT",
        })
        expect(sent.status).toBe("fulfilled")
        expect(status).toBe("SUBMITTED")
        expect(settling.settlementIntent).toBeNull()
        expect(await declarations()).toEqual([])
      }
      expect(await transitions()).toEqual([])
    }
  })

  it("the buyer's notice send against their cancel, ten times: exactly one wins each time", async () => {
    for (let run = 0; run < 10; run += 1) {
      await orderIn("IN_CUSTODY")
      const { transaction, signedXdr } = await signed(
        "MARK_PAID",
        buyer,
        "BUYER"
      )
      sendTransaction.mockClear()

      const [cancelled, sent] = await Promise.allSettled([
        staggered(run, () => cancelAsBuyer()),
        send(buyer, transaction.id, signedXdr),
      ])

      const { status } = await db.escrowTransaction.findUniqueOrThrow({
        where: { id: transaction.id },
      })
      if (cancelled.status === "fulfilled") {
        expect(sent).toMatchObject({
          status: "rejected",
          reason: { code: "SETTLEMENT_PENDING" },
        })
        expect(status).toBe("BUILT")
        expect(sendTransaction).not.toHaveBeenCalled()
        expect((await current()).settlementIntent).toBe("BUYER_CANCELLATION")
      } else {
        expect(cancelled.reason).toMatchObject({
          code: "TRANSACTION_IN_FLIGHT",
        })
        expect(sent.status).toBe("fulfilled")
        expect(status).toBe("SUBMITTED")
        expect((await current()).settlementIntent).toBeNull()
        expect(await declarations()).toEqual([])
      }
    }
  })

  it("the seller's release send against the buyer's cancel in PAYMENT_MARKED: the release always goes", async () => {
    for (let run = 0; run < 4; run += 1) {
      await orderIn("PAYMENT_MARKED")
      const { transaction, signedXdr } = await signed(
        "APPROVE_AND_RELEASE",
        seller,
        "SELLER"
      )

      const [cancelled, sent] = await Promise.allSettled([
        staggered(run, () => cancelAsBuyer()),
        send(seller, transaction.id, signedXdr),
      ])

      expect(cancelled).toMatchObject({
        status: "rejected",
        reason: { code: "TRANSITION_NOT_ALLOWED" },
      })
      expect(sent.status).toBe("fulfilled")
      expect(await current()).toMatchObject({ settlementIntent: null })
      expect(await declarations()).toEqual([])
    }
  })
})

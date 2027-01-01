import {
  Account,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OrderActor } from "@/domain/order-state-machine"
import type { Order } from "@/generated/prisma/client"
import type { OrderState } from "@/generated/prisma/enums"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import { findTransaction } from "@/lib/stellar-network"

import { submitEscrowTransaction } from "./escrow-transactions"
import { moveOrder } from "./order-transitions"
import { acceptSettlement, type SettlementAction } from "./settlement-intent"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
}))
const sendTransaction = vi.fn()
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => ({ sendTransaction })),
}))

const MINUTE = 60_000
const OPTIONS = { requestId: "settlement-intent-test" }
const DECLARATION = { textVersion: "v1" }

interface Person {
  readonly keypair: Keypair
  readonly session: AuthSession
}

let seller: Person
let buyer: Person
let order: Order
let now: Date
let sequence = 7000

async function person(): Promise<Person> {
  const keypair = Keypair.random()
  const { session } = await createSession(keypair.publicKey())
  return { keypair, session }
}

const as = (who: "buyer" | "seller" | "platform"): OrderActor =>
  who === "platform"
    ? { role: "platform" }
    : { role: who, userId: (who === "buyer" ? buyer : seller).session.userId }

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
  return order
}

const accept = (
  action: SettlementAction,
  who: "buyer" | "seller" | "platform",
  { declaration = who === "buyer" ? DECLARATION : null, at = now } = {}
) =>
  acceptSettlement(order.id, action, as(who), {
    ...OPTIONS,
    declaration,
    now: at,
  })

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.catch((cause) => cause)
  if (!(error instanceof ApiError)) throw new Error(`Not refused: ${error}`)
  return error.code
}

const current = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
const declarations = () =>
  db.cancellationDeclaration.findMany({ where: { orderId: order.id } })

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  now = new Date()
  seller = await person()
  buyer = await person()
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
  vi.restoreAllMocks()
  sendTransaction.mockReset()
  vi.mocked(findTransaction).mockReset()
})

describe("acceptSettlement: who, when, in which state (T007)", () => {
  it.each([
    ["BUYER_CANCELLATION", "buyer", "CREATED", 10 * MINUTE],
    ["BUYER_CANCELLATION", "buyer", "IN_CUSTODY", 10 * MINUTE],
    ["SELLER_CANCELLATION", "seller", "CREATED", 10 * MINUTE],
    ["DEPOSIT_TIMEOUT", "platform", "CREATED", 0],
    ["PAYMENT_TIMEOUT", "platform", "IN_CUSTODY", -1],
  ] as const)(
    "%s by the %s in %s: the intent and its time, the state untouched",
    async (action, who, state, deadlineIn) => {
      await orderIn(state, deadlineIn)

      const { order: accepted, isNew } = await accept(action, who)

      expect(isNew).toBe(true)
      expect(accepted).toMatchObject({
        state,
        settlementIntent: action,
        settlementIntentAt: now,
        version: order.version,
      })
      expect(await current()).toEqual(accepted)
    }
  )

  it.each([
    ["BUYER_CANCELLATION", "buyer", "PAYMENT_MARKED", "TRANSITION_NOT_ALLOWED"],
    ["BUYER_CANCELLATION", "buyer", "IN_DISPUTE", "TRANSITION_NOT_ALLOWED"],
    ["BUYER_CANCELLATION", "seller", "IN_CUSTODY", "ACTOR_NOT_ALLOWED"],
    ["BUYER_CANCELLATION", "platform", "CREATED", "ACTOR_NOT_ALLOWED"],
    ["SELLER_CANCELLATION", "seller", "IN_CUSTODY", "TRANSITION_NOT_ALLOWED"],
    ["SELLER_CANCELLATION", "buyer", "CREATED", "ACTOR_NOT_ALLOWED"],
    ["DEPOSIT_TIMEOUT", "buyer", "CREATED", "ACTOR_NOT_ALLOWED"],
    ["DEPOSIT_TIMEOUT", "platform", "CREATED", "DEADLINE_NOT_REACHED"],
    ["PAYMENT_TIMEOUT", "platform", "IN_CUSTODY", "DEADLINE_NOT_REACHED"],
    ["PAYMENT_TIMEOUT", "platform", "PAYMENT_MARKED", "TRANSITION_NOT_ALLOWED"],
    ["PAYMENT_TIMEOUT", "seller", "IN_CUSTODY", "ACTOR_NOT_ALLOWED"],
  ] as const)(
    "%s by the %s in %s → %s, nothing written",
    async (action, who, state, code) => {
      await orderIn(state)

      expect(await refusal(accept(action, who))).toBe(code)
      expect((await current()).settlementIntent).toBeNull()
      expect(await declarations()).toEqual([])
    }
  )

  it.each(["CREATED", "IN_CUSTODY"] as const)(
    "a cancellation in %s: allowed 1 ms before the deadline, refused at it (FR-028)",
    async (state) => {
      await orderIn(state, 1)
      expect(await accept("BUYER_CANCELLATION", "buyer")).toMatchObject({
        isNew: true,
      })

      await orderIn(state, 0)
      expect(await refusal(accept("BUYER_CANCELLATION", "buyer"))).toBe(
        "DEADLINE_PASSED"
      )
    }
  )

  it("the buyer without the declaration → DECLARATION_MISSING (FR-002)", async () => {
    await orderIn("IN_CUSTODY")

    expect(
      await refusal(
        accept("BUYER_CANCELLATION", "buyer", { declaration: null })
      )
    ).toBe("DECLARATION_MISSING")
    expect((await current()).settlementIntent).toBeNull()
  })
})

describe("acceptSettlement: the declaration (FR-003)", () => {
  it("the buyer's: its text version, the buyer and the time, with the intent", async () => {
    await orderIn("IN_CUSTODY")

    await accept("BUYER_CANCELLATION", "buyer")

    expect(await declarations()).toEqual([
      expect.objectContaining({
        buyerId: buyer.session.userId,
        textVersion: "v1",
        declaredAt: now,
      }),
    ])
    expect((await current()).settlementIntentAt).toEqual(now)
  })

  it("none for the seller or the platform, even if one is passed", async () => {
    await orderIn("CREATED")
    await accept("SELLER_CANCELLATION", "seller", { declaration: DECLARATION })
    expect(await declarations()).toEqual([])

    await orderIn("IN_CUSTODY", -1)
    await accept("PAYMENT_TIMEOUT", "platform", { declaration: DECLARATION })
    expect(await declarations()).toEqual([])
  })

  it("one database transaction: a declaration that cannot be written leaves no intent", async () => {
    await orderIn("IN_CUSTODY")
    // A row already there (written outside this function) makes the insert fail.
    await db.cancellationDeclaration.create({
      data: {
        orderId: order.id,
        buyerId: buyer.session.userId,
        textVersion: "v0",
      },
    })

    await expect(accept("BUYER_CANCELLATION", "buyer")).rejects.toThrow()

    expect((await current()).settlementIntent).toBeNull()
    expect((await current()).settlementIntentAt).toBeNull()
  })
})

describe("acceptSettlement: the lock (FR-009, FR-011)", () => {
  it("TRANSACTION_IN_FLIGHT while a transaction is SUBMITTED (FR-004)", async () => {
    await orderIn("CREATED")
    await createEscrowTransaction(order, {
      status: "SUBMITTED",
      submittedAt: now,
    })

    expect(await refusal(accept("SELLER_CANCELLATION", "seller"))).toBe(
      "TRANSACTION_IN_FLIGHT"
    )
    expect((await current()).settlementIntent).toBeNull()
  })

  it("ORDER_ON_HOLD on a held order", async () => {
    await orderIn("IN_CUSTODY")
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: now, holdCode: "TEST" },
    })

    expect(await refusal(accept("BUYER_CANCELLATION", "buyer"))).toBe(
      "ORDER_ON_HOLD"
    )
    expect(await declarations()).toEqual([])
  })

  it("the same action twice → one intent, one declaration, the first time kept; also with its own transaction in flight", async () => {
    await orderIn("IN_CUSTODY")
    const first = await accept("BUYER_CANCELLATION", "buyer")
    await createEscrowTransaction(order, {
      action: "DISPUTE",
      signerRole: "PLATFORM",
      status: "SUBMITTED",
      submittedAt: now,
    })

    const again = await accept("BUYER_CANCELLATION", "buyer", {
      at: new Date(now.getTime() + 5 * MINUTE),
    })

    expect(again).toEqual({ order: first.order, isNew: false })
    expect(await declarations()).toHaveLength(1)
  })

  it.each([
    ["BUYER_CANCELLATION", "buyer", "PAYMENT_TIMEOUT", "platform"],
    ["PAYMENT_TIMEOUT", "platform", "BUYER_CANCELLATION", "buyer"],
  ] as const)(
    "another action while %s is set → SETTLEMENT_PENDING",
    async (first, firstBy, second, secondBy) => {
      await orderIn("IN_CUSTODY")
      const at =
        firstBy === "platform" ? new Date(now.getTime() + 11 * MINUTE) : now
      await accept(first, firstBy, { at })

      expect(
        await refusal(
          accept(second, secondBy, {
            at:
              secondBy === "platform"
                ? new Date(now.getTime() + 11 * MINUTE)
                : now,
          })
        )
      ).toBe("SETTLEMENT_PENDING")
      expect((await current()).settlementIntent).toBe(first)
    }
  )

  it("two at once: the same action → one intent, one declaration; two actions → one wins", async () => {
    await orderIn("CREATED")
    const same = await Promise.all([
      accept("BUYER_CANCELLATION", "buyer"),
      accept("BUYER_CANCELLATION", "buyer"),
    ])
    expect(same.map(({ isNew }) => isNew).sort()).toEqual([false, true])
    expect(await declarations()).toHaveLength(1)

    await orderIn("CREATED")
    const both = await Promise.allSettled([
      accept("BUYER_CANCELLATION", "buyer"),
      accept("SELLER_CANCELLATION", "seller"),
    ])
    const won = both.filter(({ status }) => status === "fulfilled")
    expect(won).toHaveLength(1)
    const lost = both.find(({ status }) => status === "rejected")
    expect((lost as PromiseRejectedResult).reason).toMatchObject({
      code: "SETTLEMENT_PENDING",
    })
  })
})

describe("acceptSettlement against the seller's deposit (FR-008, #75 Done when 2)", () => {
  /** The seller's fund, built and signed in their wallet, ready to send. */
  async function signedFund() {
    sequence += 1
    const unsignedXdr = new TransactionBuilder(
      new Account(seller.keypair.publicKey(), String(sequence)),
      { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }
    )
      .addOperation(Operation.bumpSequence({ bumpTo: "0" }))
      .setTimebounds(0, Math.floor(Date.now() / 1000) + 300)
      .build()
    const fund = await createEscrowTransaction(order, {
      action: "FUND",
      status: "BUILT",
      requestedById: seller.session.userId,
      txHash: unsignedXdr.hash().toString("hex"),
      unsignedXdr: unsignedXdr.toXDR(),
      expiresAt: new Date(Date.now() + 300_000),
    })
    unsignedXdr.sign(seller.keypair)
    return { fund, signedXdr: unsignedXdr.toXDR() }
  }

  it("cancel and claimAndSend at once, ten times: exactly one wins each time", async () => {
    const outcomes = new Set<string>()
    for (let run = 0; run < 10; run += 1) {
      await orderIn("CREATED")
      const { fund, signedXdr } = await signedFund()
      sendTransaction.mockClear()

      // Staggered a little on every other run, so each side gets to start first.
      const stagger = (run % 2) * 20
      const [cancel, send] = await Promise.allSettled([
        new Promise((resolve) => setTimeout(resolve, stagger)).then(() =>
          accept("BUYER_CANCELLATION", "buyer")
        ),
        submitEscrowTransaction(
          seller.session,
          order.id,
          fund.id,
          signedXdr,
          OPTIONS
        ),
      ])

      const { settlementIntent } = await current()
      const { status } = await db.escrowTransaction.findUniqueOrThrow({
        where: { id: fund.id },
      })
      if (cancel.status === "fulfilled") {
        // The cancellation won: the deposit was refused before it was sent.
        expect(send).toMatchObject({
          status: "rejected",
          reason: { code: "SETTLEMENT_PENDING" },
        })
        expect(settlementIntent).toBe("BUYER_CANCELLATION")
        expect(status).toBe("BUILT")
        expect(sendTransaction).not.toHaveBeenCalled()
        outcomes.add("cancel")
      } else {
        expect(cancel.reason).toMatchObject({ code: "TRANSACTION_IN_FLIGHT" })
        expect(send.status).toBe("fulfilled")
        expect(settlementIntent).toBeNull()
        expect(status).toBe("SUBMITTED")
        expect(await declarations()).toEqual([])
        outcomes.add("send")
      }
    }
    expect(outcomes.size).toBeGreaterThan(0)
  })

  it("a deposit's move that read the order before the intent was accepted does not pass it", async () => {
    await orderIn("CREATED")
    const fund = await createEscrowTransaction(order, {
      action: "FUND",
      status: "CONFIRMED",
      submittedAt: now,
      confirmedAt: now,
    })

    // The cancellation holds the row lock; the move reads, then waits on its update; then the
    // intent commits. The move's update finds the intent and moves nothing.
    let move: Promise<unknown> = Promise.resolve()
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${order.id}::uuid FOR UPDATE`
      move = moveOrder({
        orderId: order.id,
        action: "DEPOSIT_VERIFIED",
        actor: as("seller"),
        requestId: OPTIONS.requestId,
        escrowTransactionId: fund.id,
      }).catch((error: unknown) => error)
      await new Promise((resolve) => setTimeout(resolve, 300))
      await tx.order.update({
        where: { id: order.id },
        data: {
          settlementIntent: "SELLER_CANCELLATION",
          settlementIntentAt: now,
        },
      })
    })

    expect(await move).toBeInstanceOf(ApiError)
    expect(await current()).toMatchObject({
      state: "CREATED",
      settlementIntent: "SELLER_CANCELLATION",
    })
    expect(
      await db.orderTransition.count({ where: { orderId: order.id } })
    ).toBe(0)
  })
})

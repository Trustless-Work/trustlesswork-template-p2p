import { randomBytes } from "node:crypto"

import {
  Account,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as confirmRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/confirm/route"
import { POST as submitRoute } from "@/app/api/orders/[id]/escrow-transactions/[txId]/submit/route"
import { TRUSTLESS_WORK_FEE_ADDRESS } from "@/domain/escrow-config"
import type { Order } from "@/generated/prisma/client"
import type { OrderState, SettlementIntent } from "@/generated/prisma/enums"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"
import type { NetworkSighting } from "@/lib/stellar-transaction"
import { EscrowServiceError } from "@/lib/trustless-work/errors"

import {
  applyStepEffect,
  confirmEscrowTransaction,
  type NewBuild,
  storeBuilt,
} from "./escrow-transactions"

vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readTransactionEffects: vi.fn(),
}))
const sendTransaction = vi.fn()
const readOnChainEscrow = vi.fn()
vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => ({ sendTransaction, readOnChainEscrow })),
}))

interface Person {
  keypair: Keypair
  userId: string
  token: string
}

const at = (id: string, txId: string) => ({
  params: Promise.resolve({ id, txId }),
})
const SENT = { result: "submitted", txHash: "x", ledger: 6415793 } as const

let seller: Person
let buyer: Person
let order: Order
let sequence = 100

async function person(): Promise<Person> {
  const keypair = Keypair.random()
  const { session, token } = await createSession(keypair.publicKey())
  return { keypair, userId: session.userId, token }
}

/** A real Stellar transaction of the seller, valid for 5 minutes unless said otherwise. */
function unsigned(
  source = seller.keypair,
  maxTime = Math.floor(Date.now() / 1000) + 300
) {
  sequence += 1
  return new TransactionBuilder(
    new Account(source.publicKey(), String(sequence)),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }
  )
    .addOperation(Operation.bumpSequence({ bumpTo: "0" }))
    .setTimebounds(0, maxTime)
    .build()
    .toXDR()
}

function signed(xdr: string, by = seller.keypair): string {
  const transaction = TransactionBuilder.fromXDR(xdr, Networks.TESTNET)
  transaction.sign(by)
  return transaction.toXDR()
}

function newBuild(unsignedXdr = unsigned()): NewBuild {
  return {
    action: "DEPLOY",
    unsignedXdr,
    signer: {
      role: "seller",
      userId: seller.userId,
      address: seller.keypair.publicKey(),
    },
  }
}

const build = (
  xdr?: string,
  assertAllowed: () => void | Promise<void> = () => {}
) => storeBuilt(order.id, newBuild(xdr), { requestId: "test", assertAllowed })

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

const submit = (
  txId: string,
  signedXdr: string,
  who = seller,
  orderId = order.id
) => submitRoute(request(who, { signedXdr }), at(orderId, txId))

const confirm = (txId: string, who: Person | null = buyer) =>
  confirmRoute(request(who), at(order.id, txId))

async function answer(response: Response, status: number) {
  const body = (await response.json()) as Record<string, unknown>
  expect({ status: response.status, body }).toMatchObject({ status })
  return body
}

const rowOf = (id: string) =>
  db.escrowTransaction.findUniqueOrThrow({ where: { id } })

/** One Stellar RPC answer. By default: not found, the node still before maxTime. */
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
const landed = (closedAt = new Date()) =>
  sighting({ status: "SUCCESS", ledger: 6415793, closedAt })
/** The node closed a ledger after any maxTime of these tests. */
const pastExpiry = () =>
  sighting({ latestLedgerCloseTime: new Date(Date.now() + 3600_000) })

function sendError(
  kind: ConstructorParameters<typeof EscrowServiceError>[0]["kind"],
  code: string | null = null,
  extra: { retryAfterSeconds?: number; status?: number } = {}
) {
  return new EscrowServiceError({
    kind,
    operation: "sendTransaction",
    code,
    traceId: "trace-1",
    ...extra,
  })
}

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  vi.mocked(findTransaction).mockResolvedValue(sighting())
  sendTransaction.mockResolvedValue(SENT)
  seller = await person()
  buyer = await person()
  order = await createOrder({
    sellerId: seller.userId,
    sellerAddress: seller.keypair.publicKey(),
    buyerId: buyer.userId,
    buyerAddress: buyer.keypair.publicKey(),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  sendTransaction.mockReset()
  readOnChainEscrow.mockReset()
  vi.mocked(findTransaction).mockReset()
  vi.mocked(readTransactionEffects).mockReset()
})

describe("storing a build", () => {
  it("keeps hash, signer and expiry from the XDR", async () => {
    const xdr = unsigned()
    const { transaction, isNew } = await build(xdr)
    const read = new Transaction(xdr, Networks.TESTNET)

    expect(isNew).toBe(true)
    expect(transaction).toMatchObject({
      status: "BUILT",
      action: "DEPLOY",
      signerRole: "SELLER",
      signerAddress: seller.keypair.publicKey(),
      requestedById: seller.userId,
      txHash: read.hash().toString("hex"),
      unsignedXdr: xdr,
      expiresAt: new Date(Number(read.timeBounds?.maxTime) * 1000),
    })
  })

  it("refuses an XDR of another signer, and what the caller refuses", async () => {
    await expect(build(unsigned(Keypair.random()))).rejects.toThrow()
    await expect(
      build(undefined, () => {
        throw new Error("step changed")
      })
    ).rejects.toThrow("step changed")
    expect(
      await db.escrowTransaction.count({ where: { orderId: order.id } })
    ).toBe(0)
  })

  it("two builds at once give one BUILT", async () => {
    // The first waits under the lock: the others must wait for it, not insert beside it.
    let isFirst = true
    const slowFirst = async () => {
      if (!isFirst) return
      isFirst = false
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    const results = await Promise.all([
      build(undefined, slowFirst),
      build(undefined, slowFirst),
      build(undefined, slowFirst),
    ])

    expect(new Set(results.map(({ transaction }) => transaction.id)).size).toBe(
      1
    )
    expect(results.filter(({ isNew }) => isNew)).toHaveLength(1)
    expect(
      await db.escrowTransaction.count({ where: { orderId: order.id } })
    ).toBe(1)
  })

  it("gives a BUILT past our clock again while the network has not passed it", async () => {
    const past = Math.floor(Date.now() / 1000) - 600
    const first = await build(unsigned(seller.keypair, past))
    vi.mocked(findTransaction).mockResolvedValue(
      sighting({ latestLedgerCloseTime: new Date((past - 1) * 1000) })
    )

    const again = await build()
    expect(again).toMatchObject({ isNew: false })
    expect(again.transaction.id).toBe(first.transaction.id)
    expect((await rowOf(first.transaction.id)).status).toBe("BUILT")
  })

  it("replaces a BUILT only when the network has passed its maxTime", async () => {
    const first = await build()
    vi.mocked(findTransaction).mockResolvedValue(pastExpiry())

    const second = await build()
    expect(second.isNew).toBe(true)
    expect(await rowOf(first.transaction.id)).toMatchObject({
      status: "EXPIRED",
      unsignedXdr: null,
    })
  })

  it("handles a BUILT found on the network as sent (G-14)", async () => {
    const first = await build()
    const closedAt = new Date("2026-12-24T08:57:04.000Z")
    vi.mocked(findTransaction).mockResolvedValue(landed(closedAt))

    await build()
    expect(await rowOf(first.transaction.id)).toMatchObject({
      status: "CONFIRMED",
      submittedAt: closedAt,
      ledgerSeq: BigInt(6415793),
      unsignedXdr: null,
    })
  })

  it("never gives a live build of another signer", async () => {
    const theirs = await createEscrowTransaction(order, {
      action: "DEPLOY",
      status: "BUILT",
      signerRole: "BUYER",
      signerAddress: buyer.keypair.publicKey(),
      unsignedXdr: unsigned(buyer.keypair),
    })

    const mine = await build()
    expect(mine.isNew).toBe(true)
    expect(mine.transaction.id).not.toBe(theirs.id)
    expect(mine.transaction.signerAddress).toBe(seller.keypair.publicKey())
  })

  it("refuses a build while a transaction is SUBMITTED", async () => {
    await createEscrowTransaction(order, {
      status: "SUBMITTED",
      submittedAt: new Date(),
    })

    await expect(build()).rejects.toMatchObject({
      code: "TRANSACTION_IN_FLIGHT",
    })
  })
})

describe("submitting", () => {
  it("marks SUBMITTED before sending, relays once, and leaves the order as it was", async () => {
    const { transaction } = await build()
    let atSend: unknown
    sendTransaction.mockImplementation(async () => {
      atSend = await rowOf(transaction.id)
      return SENT
    })
    const xdr = signed(transaction.unsignedXdr ?? "")

    const body = await answer(await submit(transaction.id, xdr), 202)
    expect(body).toMatchObject({
      id: transaction.id,
      status: "SUBMITTED",
      txHash: transaction.txHash,
      orderState: "CREATED",
    })
    expect(atSend).toMatchObject({ status: "SUBMITTED" })
    expect(sendTransaction).toHaveBeenCalledOnce()
    expect(sendTransaction).toHaveBeenCalledWith(xdr)
    expect(await rowOf(transaction.id)).toMatchObject({
      status: "SUBMITTED",
      ledgerSeq: BigInt(6415793),
    })
    // T021: the answer of the send alone never moves the order.
    expect(
      await db.order.findUniqueOrThrow({ where: { id: order.id } })
    ).toMatchObject({
      state: "CREATED",
      version: order.version,
    })
    expect(
      await db.orderTransition.count({ where: { orderId: order.id } })
    ).toBe(0)
  })

  it("after a crash between marking and sending: stays SUBMITTED, no resend, no second build", async () => {
    const { transaction } = await build()
    sendTransaction.mockRejectedValue(new Error("process died"))
    vi.mocked(findTransaction).mockRejectedValue(new Error("rpc down"))
    const xdr = signed(transaction.unsignedXdr ?? "")

    await answer(await submit(transaction.id, xdr), 202)
    expect((await rowOf(transaction.id)).status).toBe("SUBMITTED")
    await answer(await submit(transaction.id, xdr), 409)
    await expect(build()).rejects.toMatchObject({
      code: "TRANSACTION_IN_FLIGHT",
    })
    expect(sendTransaction).toHaveBeenCalledOnce()
  })

  it("two submits at once send once", async () => {
    const { transaction } = await build()
    const xdr = signed(transaction.unsignedXdr ?? "")

    const responses = await Promise.all([
      submit(transaction.id, xdr),
      submit(transaction.id, xdr),
      submit(transaction.id, xdr),
    ])
    expect(responses.map(({ status }) => status).sort()).toEqual([
      202, 409, 409,
    ])
    expect(sendTransaction).toHaveBeenCalledOnce()
  })

  it("refuses an altered XDR, another order's, another signer's, a fee-bump and a repeat", async () => {
    const { transaction } = await build()
    const xdr = transaction.unsignedXdr ?? ""

    const other = await createOrder({
      sellerId: seller.userId,
      sellerAddress: seller.keypair.publicKey(),
    })
    const otherBuilt = await storeBuilt(other.id, newBuild(), {
      requestId: "test",
      assertAllowed: () => {},
    })
    const inner = new Transaction(xdr, Networks.TESTNET)
    inner.sign(seller.keypair)
    const bump = TransactionBuilder.buildFeeBumpTransaction(
      seller.keypair,
      "1000",
      inner,
      Networks.TESTNET
    )
    bump.sign(seller.keypair)

    for (const refused of [
      signed(unsigned()),
      signed(otherBuilt.transaction.unsignedXdr ?? ""),
      signed(xdr, Keypair.random()),
      xdr,
      bump.toXDR(),
      "not an xdr",
    ]) {
      const body = await answer(await submit(transaction.id, refused), 409)
      expect(body).toMatchObject({ code: "XDR_MISMATCH" })
      expect(JSON.stringify(body)).not.toContain(refused.slice(0, 40))
    }
    expect(sendTransaction).not.toHaveBeenCalled()
    expect((await rowOf(transaction.id)).status).toBe("BUILT")

    await answer(await submit(transaction.id, signed(xdr)), 202)
    const repeated = await answer(
      await submit(transaction.id, signed(xdr)),
      409
    )
    expect(repeated).toMatchObject({ code: "ALREADY_SUBMITTED" })
    expect(sendTransaction).toHaveBeenCalledOnce()
  })

  it("refuses an expired approval without ending the transaction", async () => {
    const past = Math.floor(Date.now() / 1000) - 10
    const { transaction } = await build(unsigned(seller.keypair, past))

    const body = await answer(
      await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
      409
    )
    expect(body).toMatchObject({ code: "TRANSACTION_EXPIRED" })
    expect((await rowOf(transaction.id)).status).toBe("BUILT")
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it.each([
    [
      "leaves CREATED",
      { state: "CANCELLED" as const },
      "TRANSITION_NOT_ALLOWED",
    ],
    [
      "gets a settlement intent",
      { settlementIntent: "SELLER_CANCELLATION" as const },
      "SETTLEMENT_PENDING",
    ],
  ])(
    "sends nothing when the order %s while the submit waits for its lock",
    async (_, change, code) => {
      const { transaction } = await build()
      const xdr = signed(transaction.unsignedXdr ?? "")
      let release = () => {}
      const held = new Promise<void>((resolve) => (release = resolve))
      let markLocked = () => {}
      const locked = new Promise<void>((resolve) => (markLocked = resolve))

      // A cancellation (F-06) holds the order row first.
      const cancellation = db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "Order" WHERE "id" = ${order.id}::uuid FOR UPDATE`
          markLocked()
          await held
          await tx.order.update({ where: { id: order.id }, data: change })
        },
        { timeout: 10_000 }
      )
      await locked
      const pending = submit(transaction.id, xdr)
      await new Promise((resolve) => setTimeout(resolve, 300))
      release()
      await cancellation

      expect(await answer(await pending, 409)).toMatchObject({ code })
      expect(sendTransaction).not.toHaveBeenCalled()
      expect((await rowOf(transaction.id)).status).toBe("BUILT")
    }
  )

  it("refuses the buyer, a stranger, and after the deposit deadline", async () => {
    const { transaction } = await build()
    const xdr = signed(transaction.unsignedXdr ?? "")

    expect(
      await answer(await submit(transaction.id, xdr, buyer), 403)
    ).toMatchObject({
      code: "ACTOR_NOT_ALLOWED",
    })
    expect(
      await answer(await submit(transaction.id, xdr, await person()), 404)
    ).toMatchObject({ code: "ORDER_NOT_FOUND" })

    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: new Date(Date.now() - 1000) },
    })
    expect(await answer(await submit(transaction.id, xdr), 409)).toMatchObject({
      code: "DEADLINE_PASSED",
    })
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it("429: stays SUBMITTED; only the same hash goes again, after the wait and before the deadline", async () => {
    const { transaction } = await build()
    const xdr = signed(transaction.unsignedXdr ?? "")
    sendTransaction.mockRejectedValueOnce(
      sendError("rate_limited", "TOO_MANY_REQUESTS", { retryAfterSeconds: 3 })
    )

    const first = await answer(await submit(transaction.id, xdr), 429)
    expect(first).toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 3 })
    expect(await rowOf(transaction.id)).toMatchObject({
      status: "SUBMITTED",
      errorCode: "TOO_MANY_REQUESTS",
    })
    expect(findTransaction).not.toHaveBeenCalled()

    // Too soon: nothing is sent.
    await answer(await submit(transaction.id, xdr), 429)
    expect(sendTransaction).toHaveBeenCalledOnce()

    const earlier = new Date(Date.now() - 6000)
    await db.escrowTransaction.update({
      where: { id: transaction.id },
      data: { submittedAt: earlier },
    })
    expect(
      await answer(await submit(transaction.id, signed(unsigned())), 409)
    ).toMatchObject({ code: "XDR_MISMATCH" })

    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: new Date(Date.now() - 1000) },
    })
    expect(await answer(await submit(transaction.id, xdr), 409)).toMatchObject({
      code: "DEADLINE_PASSED",
    })
    await db.order.update({
      where: { id: order.id },
      data: { depositDeadlineAt: order.depositDeadlineAt },
    })

    await answer(await submit(transaction.id, xdr), 202)
    expect(sendTransaction).toHaveBeenCalledTimes(2)
    const row = await rowOf(transaction.id)
    expect(row).toMatchObject({ status: "SUBMITTED", errorCode: null })
    expect(row.submittedAt?.getTime()).toBeGreaterThan(earlier.getTime())
  })

  it("a refusal ends nothing: SUBMITTED with its code until the network expires it", async () => {
    const { transaction } = await build()
    sendTransaction.mockRejectedValue(
      sendError("rejected", "STELLAR_TX_INSUFFICIENT_BALANCE", { status: 422 })
    )

    const body = await answer(
      await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
      202
    )
    expect(body).toMatchObject({
      status: "SUBMITTED",
      errorCode: "STELLAR_TX_INSUFFICIENT_BALANCE",
    })
    expect(findTransaction).toHaveBeenCalledOnce()
    expect(await rowOf(transaction.id)).toMatchObject({
      status: "SUBMITTED",
      twTraceId: "trace-1",
    })

    // Not found while the node is before maxTime: the signer could still send it.
    expect(
      await confirmEscrowTransaction(transaction.id, { requestId: "t" })
    ).toMatchObject({ status: "SUBMITTED" })

    vi.mocked(findTransaction).mockResolvedValue(pastExpiry())
    expect(
      await confirmEscrowTransaction(transaction.id, { requestId: "t" })
    ).toMatchObject({
      status: "EXPIRED",
      errorCode: "STELLAR_TX_INSUFFICIENT_BALANCE",
    })
  })

  it.each([
    ["BAD_SEQ", sendError("rejected", "STELLAR_TX_BAD_SEQ", { status: 409 })],
    ["TOO_LATE", sendError("rejected", "STELLAR_TX_TOO_LATE", { status: 422 })],
    ["OPERATION_FAILED", sendError("rejected", "STELLAR_TX_OPERATION_FAILED")],
    [
      "a 5xx",
      sendError("unavailable", "STELLAR_TX_INTERNAL_ERROR", { status: 503 }),
    ],
    ["a timeout", sendError("timeout")],
    ["an unknown code", sendError("rejected", "SOMETHING_NEW")],
  ])(
    "%s: looks the hash up and stays SUBMITTED, with the code, when it is not found",
    async (_, error) => {
      const { transaction } = await build()
      sendTransaction.mockRejectedValue(error)

      const body = await answer(
        await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
        202
      )
      expect(body).toMatchObject({
        status: "SUBMITTED",
        errorCode: error.code ?? error.kind,
      })
      expect(findTransaction).toHaveBeenCalledOnce()
    }
  )

  it("BAD_SEQ with the hash found: it landed", async () => {
    const { transaction } = await build()
    sendTransaction.mockRejectedValue(
      sendError("rejected", "STELLAR_TX_BAD_SEQ")
    )
    vi.mocked(findTransaction).mockResolvedValue(landed())

    const body = await answer(
      await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
      202
    )
    expect(body).toMatchObject({ status: "CONFIRMED" })
  })

  it("FAILED only when the network says so, keeping the code", async () => {
    const { transaction } = await build()
    sendTransaction.mockRejectedValue(
      sendError("unavailable", "STELLAR_TX_FAILED")
    )
    vi.mocked(findTransaction).mockResolvedValue(
      sighting({ status: "FAILED", ledger: 9 })
    )

    const body = await answer(
      await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
      202
    )
    expect(body).toMatchObject({
      status: "FAILED",
      errorCode: "STELLAR_TX_FAILED",
    })
  })
})

describe("submitting the F-05 steps (T004): the same claim, checked by the order's rule", () => {
  const minutes = (n: number) => new Date(Date.now() + n * 60_000)

  async function stepBuilt(
    action: "MARK_PAID" | "APPROVE_AND_RELEASE",
    by: Person
  ) {
    const { transaction } = await storeBuilt(
      order.id,
      {
        action,
        unsignedXdr: unsigned(by.keypair),
        signer: {
          role: by === buyer ? "buyer" : "seller",
          userId: by.userId,
          address: by.keypair.publicKey(),
        },
      },
      { requestId: "test", assertAllowed: () => {} }
    )
    return {
      transaction,
      xdr: signed(transaction.unsignedXdr ?? "", by.keypair),
    }
  }

  it("relays the buyer's notice in custody before the payment deadline", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { state: "IN_CUSTODY", paymentDeadlineAt: minutes(30) },
    })
    const { transaction, xdr } = await stepBuilt("MARK_PAID", buyer)

    await answer(await submit(transaction.id, xdr, buyer), 202)

    expect(sendTransaction).toHaveBeenCalledExactlyOnceWith(xdr)
    expect(await rowOf(transaction.id)).toMatchObject({ status: "SUBMITTED" })
  })

  it("refuses a notice sent after the payment deadline, before it reaches the network (FR-031)", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { state: "IN_CUSTODY", paymentDeadlineAt: minutes(30) },
    })
    const { transaction, xdr } = await stepBuilt("MARK_PAID", buyer)
    await db.order.update({
      where: { id: order.id },
      data: { paymentDeadlineAt: minutes(-1) },
    })

    expect(
      await answer(await submit(transaction.id, xdr, buyer), 409)
    ).toMatchObject({ code: "DEADLINE_PASSED" })
    expect(sendTransaction).not.toHaveBeenCalled()
    expect((await rowOf(transaction.id)).status).toBe("BUILT")
  })

  it("refuses a release before the notice, and relays it after the notice in time", async () => {
    await db.order.update({
      where: { id: order.id },
      data: { state: "IN_CUSTODY", paymentDeadlineAt: minutes(30) },
    })
    const { transaction, xdr } = await stepBuilt("APPROVE_AND_RELEASE", seller)

    expect(await answer(await submit(transaction.id, xdr), 409)).toMatchObject({
      code: "TRANSITION_NOT_ALLOWED",
    })
    expect(sendTransaction).not.toHaveBeenCalled()

    await db.order.update({
      where: { id: order.id },
      data: { state: "PAYMENT_MARKED", confirmationDeadlineAt: minutes(60) },
    })
    await answer(await submit(transaction.id, xdr), 202)
    expect(sendTransaction).toHaveBeenCalledExactlyOnceWith(xdr)
  })
})

describe("confirming", () => {
  async function submitted() {
    const { transaction } = await build()
    await answer(
      await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
      202
    )
    vi.mocked(findTransaction).mockClear()
    return transaction
  }

  it("a timeout after sending, then the hash found: CONFIRMED once, then idempotent", async () => {
    const { transaction } = await build()
    sendTransaction.mockRejectedValue(sendError("timeout"))
    await answer(
      await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
      202
    )
    vi.mocked(findTransaction).mockResolvedValue(landed())

    expect(await answer(await confirm(transaction.id), 200)).toMatchObject({
      status: "CONFIRMED",
      orderState: "CREATED",
    })
    const row = await rowOf(transaction.id)
    expect(row).toMatchObject({ status: "CONFIRMED", unsignedXdr: null })
    expect(row.confirmedAt).not.toBeNull()

    vi.mocked(findTransaction).mockClear()
    expect(
      await answer(await confirm(transaction.id, seller), 200)
    ).toMatchObject({
      status: "CONFIRMED",
    })
    expect(findTransaction).not.toHaveBeenCalled()
    expect((await rowOf(transaction.id)).confirmedAt).toEqual(row.confirmedAt)
  })

  it("not found, our clock past maxTime but the node behind it: stays SUBMITTED, no rebuild", async () => {
    const past = Math.floor(Date.now() / 1000) - 60
    const { transaction } = await build(unsigned(seller.keypair, past))
    // Sent while it was valid.
    await db.escrowTransaction.update({
      where: { id: transaction.id },
      data: { status: "SUBMITTED", submittedAt: new Date((past - 30) * 1000) },
    })
    vi.mocked(findTransaction).mockResolvedValue(
      sighting({ latestLedgerCloseTime: new Date((past - 5) * 1000) })
    )

    expect(await answer(await confirm(transaction.id), 200)).toMatchObject({
      status: "SUBMITTED",
    })
    await expect(build()).rejects.toMatchObject({
      code: "TRANSACTION_IN_FLIGHT",
    })
  })

  it("not found with the node past maxTime: EXPIRED, and a rebuild is allowed", async () => {
    const transaction = await submitted()
    vi.mocked(findTransaction).mockResolvedValue(pastExpiry())

    expect(await answer(await confirm(transaction.id), 200)).toMatchObject({
      status: "EXPIRED",
    })
    expect((await rowOf(transaction.id)).unsignedXdr).toBeNull()
    expect((await build()).isNew).toBe(true)
  })

  it("answers the current status when the network cannot be read", async () => {
    const transaction = await submitted()
    vi.mocked(findTransaction).mockRejectedValue(new Error("rpc down"))

    expect(await answer(await confirm(transaction.id), 200)).toMatchObject({
      status: "SUBMITTED",
    })
  })

  it("two confirmations at once end it once", async () => {
    const transaction = await submitted()
    vi.mocked(findTransaction).mockResolvedValue(landed())

    const results = await Promise.all(
      [1, 2, 3].map(() =>
        confirmEscrowTransaction(transaction.id, { requestId: "t" })
      )
    )
    expect(results.map(({ status }) => status)).toEqual([
      "CONFIRMED",
      "CONFIRMED",
      "CONFIRMED",
    ])
  })

  it("needs a party of the order, same site; the function needs no session", async () => {
    const transaction = await submitted()

    expect(
      await answer(await confirm(transaction.id, await person()), 404)
    ).toMatchObject({
      code: "ORDER_NOT_FOUND",
    })
    await answer(await confirm(transaction.id, null), 401)
    await answer(
      await confirmRoute(
        request(buyer, undefined, "https://example.com"),
        at(order.id, transaction.id)
      ),
      403
    )
    await answer(await confirmRoute(request(buyer), at(order.id, "x")), 404)

    await expect(
      confirmEscrowTransaction(transaction.id, { requestId: "t" })
    ).resolves.toMatchObject({ status: "SUBMITTED" })
  })
})

describe("traces", () => {
  it("logs and audit entries carry the hash, never the XDR", async () => {
    const { transaction } = await build()
    const xdr = signed(transaction.unsignedXdr ?? "")
    sendTransaction.mockRejectedValue(sendError("timeout"))

    await submit(transaction.id, xdr)
    await submit(transaction.id, signed(unsigned()))

    const entries = await db.auditLog.findMany({
      where: { action: "escrow_tx.submit", entityId: transaction.id },
    })
    expect(entries).toHaveLength(2)
    expect(entries[0].metadata).toMatchObject({ txHash: transaction.txHash })

    const logged = [console.info, console.warn, console.error]
      .flatMap((spy) => vi.mocked(spy).mock.calls)
      .map((call) => call.join(" "))
      .join("\n")
    expect(logged).toContain(transaction.txHash)
    const written = JSON.stringify(entries) + logged
    for (const envelope of [xdr, transaction.unsignedXdr ?? ""]) {
      expect(written).not.toContain(envelope.slice(0, 40))
    }
  })
})

describe("a held order (#59, FR-023)", () => {
  const holdNow = () =>
    db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "PLATFORM_KEY_OUTSIDE_APP" },
    })

  it("builds nothing", async () => {
    await holdNow()

    await expect(build()).rejects.toMatchObject({
      status: 409,
      code: "ORDER_ON_HOLD",
    })
    expect(
      await db.escrowTransaction.count({ where: { orderId: order.id } })
    ).toBe(0)
  })

  it("a hold set at the same moment: the build waits for the lock and refuses", async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let markLocked = () => {}
    const locked = new Promise<void>((resolve) => (markLocked = resolve))
    const holding = db.$transaction(
      async (tx) => {
        await tx.order.update({
          where: { id: order.id },
          data: { holdAt: new Date(), holdCode: "RACE" },
        })
        markLocked()
        await gate
      },
      { timeout: 10_000 }
    )
    await locked
    const outcome = build().then(
      () => "built",
      (error: { code?: string }) => error.code
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    release()
    await holding

    expect(await outcome).toBe("ORDER_ON_HOLD")
    expect(
      await db.escrowTransaction.count({ where: { orderId: order.id } })
    ).toBe(0)
  })

  it("a transaction built before the hold is not sent after it", async () => {
    const { transaction } = await build()
    await holdNow()

    expect(
      await answer(
        await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
        409
      )
    ).toMatchObject({ code: "ORDER_ON_HOLD" })
    expect(sendTransaction).not.toHaveBeenCalled()
    expect(await rowOf(transaction.id)).toMatchObject({ status: "BUILT" })
  })

  it("a sent transaction still settles by the network rule", async () => {
    const { transaction } = await build()
    await answer(
      await submit(transaction.id, signed(transaction.unsignedXdr ?? "")),
      202
    )
    await holdNow()
    vi.mocked(findTransaction).mockResolvedValue(landed())

    expect(
      await confirmEscrowTransaction(transaction.id, { requestId: "test" })
    ).toMatchObject({ status: "CONFIRMED", orderState: "CREATED" })
  })
})

describe("F-06: the effects of the platform's rows (T006, FR-018, FR-019, FR-026)", () => {
  const OPTIONS = { requestId: "platform-effects" }
  const MINUTE = 60_000
  let wallets: PlatformAddresses
  let contractId: string
  let escrowId: string

  beforeEach(() => {
    wallets = {
      platform: Keypair.random().publicKey(),
      settlementResolver: Keypair.random().publicKey(),
      admin: Keypair.random().publicKey(),
      arbiter: Keypair.random().publicKey(),
    } as PlatformAddresses
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(
      wallets
    )
    readOnChainEscrow.mockResolvedValue({
      dispute: { isDisputed: false, resolved: true },
      released: false,
    })
  })

  /** An order of the outer parties with its escrow: in `state`, settling `intent`. */
  async function settling(
    state: OrderState,
    intent: SettlementIntent | null,
    extra: Partial<Parameters<typeof createOrder>[0]> = {}
  ) {
    order = await createOrder({
      sellerId: seller.userId,
      sellerAddress: seller.keypair.publicKey(),
      buyerId: buyer.userId,
      buyerAddress: buyer.keypair.publicKey(),
      assetAmount: "1.2340206",
      state,
      version: 3,
      settlementIntent: intent,
      settlementIntentAt: intent ? new Date(Date.now() - 5 * MINUTE) : null,
      paymentDeadlineAt: new Date(Date.now() + 10 * MINUTE),
      confirmationDeadlineAt: new Date(Date.now() - MINUTE),
      ...extra,
    })
    // The order took its amount from the offer (a cancellation gives it back).
    await db.offer.update({
      where: { id: order.offerId },
      data: { availableAmount: { decrement: order.assetAmount } },
    })
    if (intent === "BUYER_CANCELLATION") {
      await db.cancellationDeclaration.create({
        data: { orderId: order.id, buyerId: buyer.userId, textVersion: "v1" },
      })
    }
    contractId = StrKey.encodeContract(randomBytes(32))
    const escrow = await db.escrow.create({
      data: {
        orderId: order.id,
        contractId,
        network: "testnet",
        deployTxHash: randomBytes(32).toString("hex"),
      },
    })
    escrowId = escrow.id
    return order
  }

  /** A platform row of the order, signed by `signer` (the platform wallet by default). */
  function platformRow(
    action: "DISPUTE" | "RESOLVE_DISPUTE",
    status: "CONFIRMED" | "SUBMITTED",
    signer = action === "DISPUTE"
      ? wallets.platform
      : wallets.settlementResolver
  ) {
    return createEscrowTransaction(order, {
      action,
      status,
      signerRole: "PLATFORM",
      signerAddress: signer,
      requestedById: null,
      escrowId,
      contractId,
      submittedAt: new Date(Date.now() - MINUTE),
      ...(status === "CONFIRMED" && {
        confirmedAt: new Date(),
        ledgerSeq: BigInt(6561523),
      }),
    })
  }

  /** The Horizon credits of E1's resolve 604d0e1b…4b46 (research §3): 1.2440206 in all. */
  function e1Effects() {
    const credit = (account: string, amount: string, index: number) => ({
      type: "account_credited",
      paging_token: `1-${index}`,
      account,
      amount,
      asset_type: "credit_alphanum4",
      asset_code: order.assetCode,
      asset_issuer: order.assetIssuer,
      created_at: new Date(),
    })
    return [
      credit(TRUSTLESS_WORK_FEE_ADDRESS, "0.0037320", 1),
      credit(wallets.platform, "0.0124402", 2),
      credit(seller.keypair.publicKey(), "1.2278484", 3),
    ]
  }

  /** The resolve lands: found by its hash, its Horizon effects readable. */
  async function landResolve() {
    const resolve = await platformRow("RESOLVE_DISPUTE", "SUBMITTED")
    vi.mocked(findTransaction).mockResolvedValue(
      sighting({ status: "SUCCESS", ledger: 6561526, closedAt: new Date() })
    )
    vi.mocked(readTransactionEffects).mockResolvedValue(
      e1Effects() as unknown as Awaited<
        ReturnType<typeof readTransactionEffects>
      >
    )
    return resolve
  }

  const current = () => db.order.findUniqueOrThrow({ where: { id: order.id } })
  const history = () =>
    db.orderTransition.findMany({
      where: { orderId: order.id },
      orderBy: { sequence: "asc" },
    })
  const rows = async () =>
    (await db.moneyMovement.findMany({ where: { orderId: order.id } }))
      .map(({ kind, amount }) => [kind, amount.toFixed(7)])
      .sort(([a], [b]) => a.localeCompare(b))
  const disputes = () => db.dispute.findMany({ where: { orderId: order.id } })
  const E1_ROWS = [
    ["PLATFORM_FEE", "0.0124402"],
    ["PROTOCOL_FEE", "0.0037320"],
    ["RETURN_TO_SELLER", "1.2278484"],
  ]

  it("a cancellation's resolve: money rows from its Horizon effects add up to E1's balance, then straight to CANCELLED", async () => {
    await settling("IN_CUSTODY", "BUYER_CANCELLATION")
    const dispute = await platformRow("DISPUTE", "CONFIRMED")
    expect(await applyStepEffect(dispute.id, OPTIONS)).toBe("applied")
    const resolve = await landResolve()

    const status = await confirmEscrowTransaction(resolve.id, OPTIONS)

    expect(status).toMatchObject({
      status: "CONFIRMED",
      orderState: "CANCELLED",
    })
    expect(await rows()).toEqual(E1_ROWS)
    const sum = E1_ROWS.reduce(
      (total, [, amount]) => total + Number(amount) * 1e7,
      0
    )
    expect(sum).toBe(12_440_206)
    expect(readOnChainEscrow).toHaveBeenCalledTimes(1)
    const moves = await history()
    expect(moves.map(({ toState }) => toState)).not.toContain("IN_DISPUTE")
    expect(moves.at(-1)).toMatchObject({
      fromState: "IN_CUSTODY",
      toState: "CANCELLED",
      reason: "BUYER_CANCELLATION",
      actorRole: "BUYER",
      actorId: buyer.userId,
      escrowTransactionId: resolve.id,
    })
    expect(await disputes()).toEqual([])
    expect((await current()).closedAt).not.toBeNull()
  })

  it("applying any effect twice, or two at once, changes nothing", async () => {
    await settling("IN_CUSTODY", "PAYMENT_TIMEOUT")
    const dispute = await platformRow("DISPUTE", "CONFIRMED")
    const resolve = await landResolve()
    await confirmEscrowTransaction(resolve.id, OPTIONS)
    const before = {
      order: await current(),
      history: await history(),
      rows: await rows(),
    }

    const outcomes = await Promise.all([
      applyStepEffect(resolve.id, OPTIONS),
      applyStepEffect(resolve.id, OPTIONS),
      applyStepEffect(dispute.id, OPTIONS),
      confirmEscrowTransaction(resolve.id, OPTIONS),
    ])

    expect(outcomes.slice(0, 3)).toEqual(["applied", "applied", "applied"])
    expect(await current()).toEqual(before.order)
    expect(await history()).toEqual(before.history)
    expect(await rows()).toEqual(before.rows)
    // A timeout's return: moved by the platform, with the timeout as its reason.
    expect(before.history.at(-1)).toMatchObject({
      reason: "PAYMENT_TIMEOUT",
      actorRole: "PLATFORM",
      actorId: null,
    })
  })

  it.each([
    ["IN_CUSTODY", "BUYER_CANCELLATION"],
    ["IN_CUSTODY", "PAYMENT_TIMEOUT"],
    ["CREATED", "DEPOSIT_TIMEOUT"],
    ["CREATED", "SELLER_CANCELLATION"],
  ] as const)(
    "the platform's dispute in %s under %s: no move and no Dispute row, also applied twice (FR-019)",
    async (state, intent) => {
      await settling(state, intent)
      const dispute = await platformRow("DISPUTE", "CONFIRMED")

      expect(await applyStepEffect(dispute.id, OPTIONS)).toBe("applied")
      expect(await applyStepEffect(dispute.id, OPTIONS)).toBe("applied")

      expect((await current()).state).toBe(state)
      expect(await history()).toEqual([])
      expect(await disputes()).toEqual([])
    }
  )

  it("the confirmation timeout's dispute: IN_DISPUTE with exactly one Dispute row, also applied twice and at once", async () => {
    await settling("PAYMENT_MARKED", null)
    const dispute = await platformRow("DISPUTE", "CONFIRMED")

    const outcomes = await Promise.all([
      applyStepEffect(dispute.id, OPTIONS),
      applyStepEffect(dispute.id, OPTIONS),
    ])
    expect(await applyStepEffect(dispute.id, OPTIONS)).toBe("applied")

    expect(outcomes).toEqual(["applied", "applied"])
    expect((await current()).state).toBe("IN_DISPUTE")
    const moves = await history()
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatchObject({
      fromState: "PAYMENT_MARKED",
      toState: "IN_DISPUTE",
      reason: "CONFIRMATION_TIMEOUT",
      actorRole: "PLATFORM",
      actorId: null,
      escrowTransactionId: dispute.id,
    })
    expect(await disputes()).toEqual([
      expect.objectContaining({
        reason: "CONFIRMATION_TIMEOUT",
        openedByRole: "PLATFORM",
        openedById: null,
      }),
    ])
  })

  it("a late resolve on a CANCELLED order writes its rows only: no move, no chain read", async () => {
    await settling("CANCELLED", "BUYER_CANCELLATION", {
      closedAt: new Date(Date.now() - MINUTE),
    })
    const resolve = await landResolve()

    await confirmEscrowTransaction(resolve.id, OPTIONS)
    expect(await applyStepEffect(resolve.id, OPTIONS)).toBe("applied")

    expect(await rows()).toEqual(E1_ROWS)
    expect(await history()).toEqual([])
    expect((await current()).state).toBe("CANCELLED")
    expect(readOnChainEscrow).not.toHaveBeenCalled()
  })

  it("a resolve landed while the chain does not read resolved yet: rows, no move; moved once it does", async () => {
    await settling("IN_CUSTODY", "BUYER_CANCELLATION")
    const resolve = await landResolve()
    readOnChainEscrow.mockResolvedValue({
      dispute: { isDisputed: true, resolved: false },
      released: false,
    })

    await confirmEscrowTransaction(resolve.id, OPTIONS)

    expect((await current()).state).toBe("IN_CUSTODY")
    expect(await rows()).toEqual(E1_ROWS)
    expect(await applyStepEffect(resolve.id, OPTIONS)).toBe("waiting")

    readOnChainEscrow.mockRejectedValue(new Error("unreadable"))
    expect(await applyStepEffect(resolve.id, OPTIONS)).toBe("waiting")

    readOnChainEscrow.mockResolvedValue({
      dispute: { isDisputed: false, resolved: true },
      released: false,
    })
    expect(await applyStepEffect(resolve.id, OPTIONS)).toBe("applied")
    expect((await current()).state).toBe("CANCELLED")
    expect(await rows()).toEqual(E1_ROWS)
  })

  it("a held order: the resolve's move waits for the lift (OD-B20)", async () => {
    await settling("IN_CUSTODY", "BUYER_CANCELLATION")
    await db.order.update({
      where: { id: order.id },
      data: { holdAt: new Date(), holdCode: "TEST" },
    })
    const resolve = await landResolve()
    await confirmEscrowTransaction(resolve.id, OPTIONS)
    expect(await applyStepEffect(resolve.id, OPTIONS)).toBe("held")
    expect((await current()).state).toBe("IN_CUSTODY")

    await db.order.update({
      where: { id: order.id },
      data: { holdAt: null, holdCode: null },
    })
    expect(await applyStepEffect(resolve.id, OPTIONS)).toBe("applied")
    expect((await current()).state).toBe("CANCELLED")
  })

  it("a platform row signed by another key is refused: the resolver's dispute, the wallet's resolve", async () => {
    await settling("PAYMENT_MARKED", null)
    const dispute = await platformRow(
      "DISPUTE",
      "CONFIRMED",
      wallets.settlementResolver
    )
    expect(await applyStepEffect(dispute.id, OPTIONS)).toBe("refused")
    expect((await current()).state).toBe("PAYMENT_MARKED")

    await settling("IN_CUSTODY", "BUYER_CANCELLATION")
    const resolve = await platformRow(
      "RESOLVE_DISPUTE",
      "CONFIRMED",
      wallets.platform
    )
    expect(await applyStepEffect(resolve.id, OPTIONS)).toBe("refused")
    expect((await current()).state).toBe("IN_CUSTODY")
    expect(await disputes()).toEqual([])
  })

  it("a wallet dispute in custody is judged by when it was sent (OD-B25), not when it was seen", async () => {
    const deadline = new Date(Date.now() - MINUTE)
    const adopted = (submittedAt: Date) =>
      createEscrowTransaction(order, {
        action: "DISPUTE",
        status: "CONFIRMED",
        signerRole: "BUYER",
        signerAddress: buyer.keypair.publicKey(),
        requestedById: null,
        escrowId,
        contractId,
        submittedAt,
        confirmedAt: new Date(),
      })

    await settling("IN_CUSTODY", null, { paymentDeadlineAt: deadline })
    const inTime = await adopted(new Date(deadline.getTime() - 1))
    expect(await applyStepEffect(inTime.id, OPTIONS)).toBe("applied")
    expect((await current()).state).toBe("IN_DISPUTE")

    await settling("IN_CUSTODY", null, { paymentDeadlineAt: deadline })
    const late = await adopted(deadline)
    expect(await applyStepEffect(late.id, OPTIONS)).toBe("refused")
    expect((await current()).state).toBe("IN_CUSTODY")
  })
})

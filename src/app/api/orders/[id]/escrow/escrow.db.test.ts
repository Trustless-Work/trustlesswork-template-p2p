import { randomBytes, randomUUID } from "node:crypto"
import { Keypair, StrKey } from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { Prisma } from "@/generated/prisma/client"
import type { OrderUncheckedCreateInput } from "@/generated/prisma/models"
import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createOrder, createTransition } from "@/lib/db/testing/records"
import { serverEnv } from "@/lib/env/server"
import { trustlessWork } from "@/lib/trustless-work/client"
import {
  EscrowServiceError,
  type EscrowServiceErrorKind,
  NOT_CONFIGURED,
} from "@/lib/trustless-work/errors"
import detailAnswer from "@/lib/trustless-work/fixtures/escrow-detail-released.json"
import onChainAnswer from "@/lib/trustless-work/fixtures/onchain-escrow-released.json"
import {
  escrowDetailSchema,
  onChainEscrowSchema,
} from "@/lib/trustless-work/schemas"

import { GET as read } from "./route"

vi.mock("@/lib/trustless-work/client", () => ({ trustlessWork: vi.fn() }))

// The answers of the real T008 escrow 1 (released, excess withdrawn), with its real wallets.
const { roles } = onChainAnswer
const BUYER = roles.receiver
const SELLER = roles.approvers[0]
const [ARBITER, RESOLVER] = roles.disputeResolvers
const TODAY = {
  platform: roles.platform,
  settlementResolver: RESOLVER,
  admin: roles.admin,
  arbiter: ARBITER,
}

/** Testnet USDC: the issuer behind the fixture's asset contract. */
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"

const readEscrow = vi.fn()
const readOnChainEscrow = vi.fn()

interface Person {
  userId: string
  token: string
  address: string
}

let buyer: Person
let seller: Person
/** Unique per order; Trustless Work answers with the T008 escrow whatever it is. */
let contractId: string

const at = (id: string) => ({ params: Promise.resolve({ id }) })
const request = (token?: string) =>
  new NextRequest("http://localhost:3000/api/orders/x/escrow", {
    headers: token ? { cookie: `p2p_session=${token}` } : {},
  })

async function person(): Promise<Person> {
  const { session, token } = await createSession()
  return { userId: session.userId, token, address: session.walletAddress }
}

/** An order of the T008 parties, in custody, with its escrow reference. */
async function orderWithEscrow(
  overrides: Partial<OrderUncheckedCreateInput> = {}
) {
  const order = await createOrder({
    buyerId: buyer.userId,
    sellerId: seller.userId,
    buyerAddress: BUYER,
    sellerAddress: SELLER,
    assetIssuer: USDC_ISSUER,
    state: "IN_CUSTODY",
    version: 1,
    paymentDeadlineAt: new Date(Date.now() + 600_000),
    ...overrides,
  })
  await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: randomBytes(32).toString("hex"),
    },
  })
  return order
}

const panelOf = async (token: string, id: string) => {
  const response = await read(request(token), at(id))
  expect(response.status).toBe(200)
  return (await response.json()) as Record<string, unknown>
}

const failure = (kind: EscrowServiceErrorKind, code: string | null = null) =>
  new EscrowServiceError({
    kind,
    operation: "readEscrow",
    status: kind === "rejected" ? 404 : null,
    code,
    traceId: "trace-must-not-leak",
  })

beforeEach(async () => {
  vi.mocked(trustlessWork).mockReturnValue({
    readEscrow,
    readOnChainEscrow,
  } as never)
  readEscrow.mockResolvedValue(escrowDetailSchema.parse(detailAnswer))
  readOnChainEscrow.mockResolvedValue(onChainEscrowSchema.parse(onChainAnswer))
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(
    TODAY as never
  )
  buyer = await person()
  seller = await person()
  contractId = StrKey.encodeContract(randomBytes(32))
})

describe("who reads the escrow", () => {
  it("both parties read it", async () => {
    const { id } = await orderWithEscrow()
    expect(await panelOf(buyer.token, id)).toMatchObject({ exists: true })
    expect(await panelOf(seller.token, id)).toMatchObject({ exists: true })
  })

  it("anyone else gets the 404 of the order, for foreign, unknown and malformed ids", async () => {
    const { id } = await orderWithEscrow()
    const outsider = await person()
    for (const each of [id, randomUUID(), "x"]) {
      const response = await read(request(outsider.token), at(each))
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ code: "ORDER_NOT_FOUND" })
    }
    expect((await read(request(), at(id))).status).toBe(401)
    expect(readEscrow).not.toHaveBeenCalled()
  })

  it("OD-B06: the arbiter reads it only once the order is or was disputed", async () => {
    const arbiter = await person()
    vi.spyOn(serverEnv.escrow, "arbiterAddress", "get").mockReturnValue(
      arbiter.address as never
    )
    const order = await orderWithEscrow({ state: "PAYMENT_MARKED", version: 2 })
    expect((await read(request(arbiter.token), at(order.id))).status).toBe(404)

    await createTransition(order, { sequence: 3, toState: "IN_DISPUTE" })
    await db.order.update({
      where: { id: order.id },
      data: { state: "IN_DISPUTE", version: 3 },
    })
    expect(await panelOf(arbiter.token, order.id)).toMatchObject({
      exists: true,
    })
  })
})

describe("what the escrow panel shows", () => {
  it("says there is no escrow before the deposit, without asking Trustless Work", async () => {
    const order = await createOrder({
      buyerId: buyer.userId,
      sellerId: seller.userId,
    })
    expect(await panelOf(buyer.token, order.id)).toEqual({ exists: false })
    expect(readEscrow).not.toHaveBeenCalled()
  })

  it("the live escrow, with every address named, and nothing else of the answer", async () => {
    const { id } = await orderWithEscrow()

    expect(await panelOf(seller.token, id)).toEqual({
      exists: true,
      contractId,
      assetCode: "USDC",
      status: "released",
      amount: "1.2340206",
      balance: "0",
      milestone: {
        description: "Buyer pays seller off-chain",
        status: "pending",
        approved: true,
      },
      roles: [
        { role: "approver", address: SELLER, name: "seller" },
        { role: "serviceProvider", address: BUYER, name: "buyer" },
        { role: "releaseSigner", address: SELLER, name: "seller" },
        { role: "disputeResolver", address: ARBITER, name: "arbiter" },
        {
          role: "disputeResolver",
          address: RESOLVER,
          name: "settlementResolver",
        },
        { role: "receiver", address: BUYER, name: "buyer" },
        { role: "platform", address: roles.platform, name: "platform" },
        { role: "admin", address: roles.admin, name: "admin" },
      ],
      deposits: [
        {
          from: SELLER,
          fromName: "seller",
          amount: "1.7340267",
          txHash:
            "95751e2e7bb8d7bee06d3c808a705edbdb4efbcf6dffd214aa899efb572c8957",
          at: "2026-12-24T09:28:09.000Z",
        },
      ],
      depositsHasMore: false,
      viewerUrl: `https://viewer.trustlesswork.com/${contractId}`,
      explorerUrl: `https://stellar.expert/explorer/testnet/contract/${contractId}`,
    })
    expect(readEscrow).toHaveBeenCalledWith(contractId)
    expect(readOnChainEscrow).toHaveBeenCalledWith(contractId)
  })

  it("still works when the platform wallets changed since the order: they are unknown", async () => {
    const { id } = await orderWithEscrow()
    const other = () => Keypair.random().publicKey()
    const settings = vi.spyOn(serverEnv.escrow, "platformAddresses", "get")

    for (const today of [
      {
        platform: other(),
        settlementResolver: other(),
        admin: other(),
        arbiter: other(),
      },
      null,
    ]) {
      settings.mockReturnValue(today as never)
      const panel = (await panelOf(buyer.token, id)) as {
        roles: { name: string }[]
      }
      expect(panel.roles.map(({ name }) => name)).toEqual([
        "seller",
        "buyer",
        "seller",
        "unknown",
        "unknown",
        "buyer",
        "unknown",
        "unknown",
      ])
    }
  })

  it("shows only deposits of the order's asset, also without the escrow settings", async () => {
    const { id } = await orderWithEscrow()
    const [real] = detailAnswer.deposits
    if (!real) throw new Error("the fixture has a deposit")
    const stranger = Keypair.random().publicKey()
    const fakeToken = StrKey.encodeContract(randomBytes(32))
    readEscrow.mockResolvedValue(
      escrowDetailSchema.parse({
        ...detailAnswer,
        deposits: [
          real,
          {
            ...real,
            fromAddress: stranger,
            amount: "1000",
            txHash: "a".repeat(64),
            assetInfo: { ...real.assetInfo, contractId: fakeToken },
          },
          {
            ...real,
            fromAddress: stranger,
            amount: "0.5",
            txHash: "b".repeat(64),
          },
        ],
      })
    )
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue(null)

    const panel = (await panelOf(buyer.token, id)) as {
      deposits: { from: string; fromName: string; amount: string }[]
    }
    expect(
      panel.deposits.map(({ fromName, amount }) => [fromName, amount])
    ).toEqual([
      ["seller", "1.7340267"],
      ["unknown", "0.5"],
    ])
  })

  it("is read again on every request", async () => {
    const { id } = await orderWithEscrow()
    await panelOf(buyer.token, id)
    readEscrow.mockResolvedValue(
      escrowDetailSchema.parse({
        ...detailAnswer,
        escrow: { ...detailAnswer.escrow, status: "disputed" },
      })
    )
    expect(await panelOf(buyer.token, id)).toMatchObject({
      status: "disputed",
    })
    expect(readEscrow).toHaveBeenCalledTimes(2)
  })
})

describe("when Trustless Work fails", () => {
  it.each([
    ["unavailable", null],
    ["timeout", null],
    ["rate_limited", null],
    ["unexpected", null],
    ["rejected", NOT_CONFIGURED],
  ] as const)("%s %s: 503 with a safe message", async (kind, code) => {
    const { id } = await orderWithEscrow()
    readOnChainEscrow.mockRejectedValue(failure(kind, code))

    const response = await read(request(buyer.token), at(id))
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body).toEqual({
      code: "ESCROW_UNAVAILABLE",
      message: "Trustless Work could not be read. Try again in a moment.",
      requestId: expect.any(String),
    })
  })

  it("an escrow that is not indexed yet: 503 that says so", async () => {
    const { id } = await orderWithEscrow()
    // Also when the contract read fails too, and fails first.
    readEscrow.mockImplementation(
      () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(failure("rejected", "ESCROW_NOT_FOUND")), 20)
        )
    )
    readOnChainEscrow.mockRejectedValue(failure("unexpected"))

    const response = await read(request(buyer.token), at(id))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      code: "ESCROW_UNAVAILABLE",
      message:
        "Trustless Work has not indexed this escrow yet. Try again in a moment.",
    })
  })

  it("an escrow without a milestone: 503", async () => {
    const { id } = await orderWithEscrow()
    readOnChainEscrow.mockResolvedValue(
      onChainEscrowSchema.parse({ ...onChainAnswer, milestones: [] })
    )
    expect((await read(request(buyer.token), at(id))).status).toBe(503)
  })
})

describe("FR-021: only the escrow reference is stored", () => {
  const REFERENCE = [
    "id",
    "orderId",
    "contractId",
    "network",
    "type",
    "contractVersion",
    "deployTxHash",
    "createdAt",
    // When our own reconciliation ran: not escrow data (F-13 data-model.md, OD-T19).
    "reconciledAt",
  ]

  async function snapshot() {
    const counts = await Promise.all(
      Object.values(Prisma.ModelName).map(async (model) => [
        model,
        await (
          db[
            (model.charAt(0).toLowerCase() + model.slice(1)) as "order"
          ] as unknown as { count(): Promise<number> }
        ).count(),
      ])
    )
    return {
      counts,
      orders: await db.order.findMany({ orderBy: { id: "asc" } }),
      escrows: await db.escrow.findMany({ orderBy: { id: "asc" } }),
    }
  }

  it("the Escrow model has the reference columns only", () => {
    expect(Object.keys(Prisma.EscrowScalarFieldEnum).sort()).toEqual(
      [...REFERENCE].sort()
    )
  })

  it("reading the panel of an escrow with a deposit writes nothing at all", async () => {
    const order = await orderWithEscrow()
    const outsider = await person()
    const before = await snapshot()

    await panelOf(buyer.token, order.id)
    readEscrow.mockRejectedValue(failure("unavailable"))
    expect((await read(request(buyer.token), at(order.id))).status).toBe(503)
    expect((await read(request(outsider.token), at(order.id))).status).toBe(404)

    expect(await snapshot()).toEqual(before)
  })
})

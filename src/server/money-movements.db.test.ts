import { randomBytes } from "node:crypto"

import { StrKey } from "@stellar/stellar-sdk"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { EscrowTransaction, Order } from "@/generated/prisma/client"
import type { EscrowAction } from "@/generated/prisma/enums"
import { transactionUrl } from "@/helpers/stellar.helper"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import releaseEffects from "@/lib/fixtures/horizon-effects-t008-release.json"
import withdrawEffects from "@/lib/fixtures/horizon-effects-t008-withdraw.json"
import { serverEnv } from "@/lib/env/server"
import { horizonEffectsPageSchema } from "@/lib/schemas/horizon.schema"
import { findTransaction, readTransactionEffects } from "@/lib/stellar-network"

import { confirmEscrowTransaction } from "./escrow-transactions"

vi.mock("@/lib/trustless-work/client", () => ({
  trustlessWork: vi.fn(() => {
    throw new Error("Trustless Work is not called by these tests")
  }),
}))
vi.mock("@/lib/stellar-network", () => ({
  findTransaction: vi.fn(),
  readWallet: vi.fn(),
  readTransactionEffects: vi.fn(),
}))

// The parties and wallets of the real T008 escrow 1 (research §3), whose effects are recorded.
const BUYER = "GB7734Z3XAJUTYYNOIFF32LFLZIOCDL4D53XSVFZGH7NTKHW3VK4RT4A"
const SELLER = "GDZSKLQBZ7MU3VOBM4HQ6KXLNCYL7DGF3GYES4CZ2W3BKHZGPK4V576H"
const PLATFORM = "GB7TQW4FBSNVZIWYW5M7DP5Z6JTFTXX7GOWNUGM6JJQ7YX5M2O2GNXEU"
const PROTOCOL = "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF"
const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
const LEDGER = 6416175

const effectsOf = (answer: unknown) =>
  horizonEffectsPageSchema.parse(answer)._embedded.records

let order: Order
let contractId: string
let escrowId: string

function landed() {
  vi.mocked(findTransaction).mockResolvedValue({
    source: "rpc",
    status: "SUCCESS",
    ledger: LEDGER,
    closedAt: new Date("2026-12-24T09:31:12Z"),
    latestLedgerCloseTime: new Date(),
    oldestLedgerCloseTime: new Date(Date.now() - 7 * 24 * 3600_000),
  })
}

function payout(action: EscrowAction): Promise<EscrowTransaction> {
  return createEscrowTransaction(order, {
    action,
    status: "SUBMITTED",
    escrowId,
    contractId,
    signerRole: action === "WITHDRAW_EXCESS" ? "PLATFORM" : "SELLER",
    signerAddress: SELLER,
    submittedAt: new Date(Date.now() - 60_000),
  })
}

const confirm = (transaction: EscrowTransaction) =>
  confirmEscrowTransaction(transaction.id, { requestId: "test-money" })
const movements = () =>
  db.moneyMovement.findMany({
    where: { orderId: order.id },
    orderBy: { amount: "desc" },
  })
const brief = async () =>
  (await movements()).map(({ kind, amount, toAddress }) => [
    kind,
    amount.toFixed(7),
    toAddress,
  ])

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {})
  }
  vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue({
    platform: PLATFORM,
    settlementResolver: StrKey.encodeEd25519PublicKey(randomBytes(32)),
    admin: StrKey.encodeEd25519PublicKey(randomBytes(32)),
    arbiter: StrKey.encodeEd25519PublicKey(randomBytes(32)),
  } as never)
  order = await createOrder({
    buyerAddress: BUYER,
    sellerAddress: SELLER,
    assetIssuer: ISSUER,
    assetAmount: "1.2340206",
    protocolFeePercent: "0.3",
    platformFeePercent: "1",
    state: "PAYMENT_MARKED",
    version: 2,
    // Every PAYMENT_MARKED order has one (moveOrder sets it): the release's rule reads it.
    confirmationDeadlineAt: new Date(Date.now() + 3600_000),
  })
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
  landed()
  vi.mocked(readTransactionEffects).mockResolvedValue(effectsOf(releaseEffects))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(findTransaction).mockReset()
  vi.mocked(readTransactionEffects).mockReset()
})

describe("a confirmed payout records its money from Horizon effects (FR-015, FR-016)", () => {
  it("the T008 release: payout, protocol fee and platform fee, with the confirmation", async () => {
    const release = await payout("APPROVE_AND_RELEASE")

    expect(await confirm(release)).toMatchObject({ status: "CONFIRMED" })
    expect(await brief()).toEqual([
      ["PAYOUT_TO_BUYER", "1.2179784", BUYER],
      ["PLATFORM_FEE", "0.0123402", PLATFORM],
      ["PROTOCOL_FEE", "0.0037020", PROTOCOL],
    ])
    for (const row of await movements()) {
      expect(row).toMatchObject({
        escrowId,
        assetCode: "USDC",
        assetIssuer: ISSUER,
        fromAddress: contractId,
        txHash: release.txHash,
        ledgerSeq: BigInt(LEDGER),
        // The ledger close time recorded in the effects.
        occurredAt: new Date("2026-12-24T09:28:19Z"),
      })
    }
    expect(readTransactionEffects).toHaveBeenCalledWith(release.txHash)
  })

  it("the T008 withdraw: the excess to the seller and both fees (G-11)", async () => {
    vi.mocked(readTransactionEffects).mockResolvedValue(
      effectsOf(withdrawEffects)
    )
    await confirm(await payout("WITHDRAW_EXCESS"))

    expect(await brief()).toEqual([
      ["EXCESS_TO_SELLER", "0.4935061", SELLER],
      ["PLATFORM_FEE", "0.0050000", PLATFORM],
      ["PROTOCOL_FEE", "0.0015000", PROTOCOL],
    ])
  })

  it("a credit of 0 in the effects does not leave the payout unconfirmed (CHECK amount > 0)", async () => {
    vi.mocked(readTransactionEffects).mockResolvedValue([
      ...effectsOf(releaseEffects),
      ...effectsOf({
        _embedded: {
          records: [
            {
              type: "account_credited",
              paging_token: "27557231725924353-7",
              account: StrKey.encodeEd25519PublicKey(randomBytes(32)),
              amount: "0.0000000",
              asset_type: "credit_alphanum4",
              asset_code: "USDC",
              asset_issuer: ISSUER,
              created_at: "2026-12-24T09:28:19Z",
            },
          ],
        },
      }),
    ])

    expect(await confirm(await payout("APPROVE_AND_RELEASE"))).toMatchObject({
      status: "CONFIRMED",
    })
    expect(await movements()).toHaveLength(3)
  })

  it("reprocessing adds nothing: again, at the same moment, and after a reset to SUBMITTED", async () => {
    const release = await payout("APPROVE_AND_RELEASE")
    await Promise.all([confirm(release), confirm(release), confirm(release)])
    await confirm(release)
    await db.escrowTransaction.update({
      where: { id: release.id },
      data: { status: "SUBMITTED" },
    })
    await confirm(release)

    expect(await movements()).toHaveLength(3)
  })

  it("effects not readable yet: not yet, nothing written; then confirmed with its rows", async () => {
    const release = await payout("APPROVE_AND_RELEASE")
    vi.mocked(readTransactionEffects).mockRejectedValueOnce(
      new Error("horizon 404")
    )

    expect(await confirm(release)).toMatchObject({ status: "SUBMITTED" })
    expect(await movements()).toEqual([])

    expect(await confirm(release)).toMatchObject({ status: "CONFIRMED" })
    expect(await movements()).toHaveLength(3)
  })

  it("a mismatch confirms the transaction, writes no row and alerts once, without a hold", async () => {
    vi.spyOn(serverEnv.escrow, "platformAddresses", "get").mockReturnValue({
      platform: StrKey.encodeEd25519PublicKey(randomBytes(32)),
      settlementResolver: StrKey.encodeEd25519PublicKey(randomBytes(32)),
      admin: StrKey.encodeEd25519PublicKey(randomBytes(32)),
      arbiter: StrKey.encodeEd25519PublicKey(randomBytes(32)),
    } as never)
    const release = await payout("APPROVE_AND_RELEASE")

    expect(await confirm(release)).toMatchObject({ status: "CONFIRMED" })
    // The same fact read again, by webhook or tick: one alert row for good (append-only).
    await db.escrowTransaction.update({
      where: { id: release.id },
      data: { status: "SUBMITTED" },
    })
    await Promise.all([confirm(release), confirm(release)])

    expect(await movements()).toEqual([])
    const alerts = await db.auditLog.findMany({
      where: { entityId: order.id, action: "INTEGRITY_ALERT" },
    })
    expect(alerts).toMatchObject([
      {
        entityType: "Order",
        outcome: "ERROR",
        errorCode: "MONEY_MISMATCH",
        actorRole: "PLATFORM",
        metadata: {
          txHash: release.txHash,
          reason: "UNKNOWN_RECIPIENT",
          hold: false,
        },
      },
    ])
    expect(
      await db.order.findUniqueOrThrow({ where: { id: order.id } })
    ).toMatchObject({ holdAt: null, holdCode: null, state: "PAYMENT_MARKED" })
    const logged = vi
      .mocked(console.error)
      .mock.calls.map(([line]) => String(line))
      .filter((line) => line.includes('"event":"integrity.alert"'))
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('"alert":true')
    expect(logged[0]).toContain('"alertCode":"MONEY_MISMATCH"')
  })

  it("a failed payout reads no effects and writes no row", async () => {
    vi.mocked(findTransaction).mockResolvedValue({
      source: "rpc",
      status: "FAILED",
      ledger: LEDGER,
      closedAt: new Date(),
      latestLedgerCloseTime: new Date(),
      oldestLedgerCloseTime: new Date(Date.now() - 7 * 24 * 3600_000),
    })
    expect(await confirm(await payout("APPROVE_AND_RELEASE"))).toMatchObject({
      status: "FAILED",
    })
    expect(readTransactionEffects).not.toHaveBeenCalled()
    expect(await movements()).toEqual([])
  })

  it.each<EscrowAction>(["DEPLOY", "FUND", "MARK_PAID", "DISPUTE"])(
    "%s never reads effects",
    async (action) => {
      // With its escrow recorded: no deploy effect, no deposit check (the order is past CREATED).
      const transaction = await createEscrowTransaction(order, {
        action,
        escrowId,
        status: "SUBMITTED",
        submittedAt: new Date(Date.now() - 60_000),
      })
      vi.mocked(readTransactionEffects).mockRejectedValue(new Error("down"))

      await confirmEscrowTransaction(transaction.id, { requestId: "t" }).catch(
        () => null
      )
      expect(readTransactionEffects).not.toHaveBeenCalled()
      expect(
        (
          await db.escrowTransaction.findUniqueOrThrow({
            where: { id: transaction.id },
          })
        ).status
      ).toBe("CONFIRMED")
    }
  )
})

describe("each row opens its transaction in the explorer (T028)", () => {
  it("txHash and the escrow's network form the link of stellar.helper", async () => {
    const release = await payout("APPROVE_AND_RELEASE")
    await confirm(release)
    const { network } = await db.escrow.findUniqueOrThrow({
      where: { id: escrowId },
    })

    const rows = await movements()
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(transactionUrl(row.txHash)).toBe(
        `https://stellar.expert/explorer/${network}/tx/${release.txHash}`
      )
    }
  })
})

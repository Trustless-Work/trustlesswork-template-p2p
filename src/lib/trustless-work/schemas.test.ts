import { describe, expect, it } from "vitest"

import detailFixture from "./fixtures/escrow-detail.json"
import onChainFixture from "./fixtures/onchain-escrow.json"
import notFound from "./fixtures/problem-escrow-not-found.json"
import sendDeployed from "./fixtures/send-deployed.json"
import {
  escrowBalancesSchema,
  escrowDetailSchema,
  onChainEscrowSchema,
  problemDetailsSchema,
  sendTransactionSchema,
} from "./schemas"

const HASH = sendDeployed.txHash

describe("sendTransactionSchema (TW-TX-3)", () => {
  it("branches on code before contractId", () => {
    expect(
      sendTransactionSchema.parse({
        txHash: HASH,
        ledger: 1,
        code: "STELLAR_TX_SUBMITTED_INDEXER_LAGGING",
        contractId: sendDeployed.contractId,
      })
    ).toEqual({ result: "indexer_lagging", txHash: HASH, ledger: 1 })
  })

  it("does not keep the escrow of a deploy answer", () => {
    expect(sendTransactionSchema.parse(sendDeployed)).not.toHaveProperty(
      "escrow"
    )
  })

  it.each([
    ["neither code nor contractId", { txHash: HASH, ledger: 1 }],
    ["an unknown code", { txHash: HASH, ledger: 1, code: "STELLAR_TX_MAYBE" }],
    ["no ledger", { txHash: HASH, code: "STELLAR_TX_SUBMITTED" }],
    [
      "an upper-case hash",
      { txHash: HASH.toUpperCase(), ledger: 1, code: "STELLAR_TX_SUBMITTED" },
    ],
  ])("refuses %s", (_name, body) => {
    expect(sendTransactionSchema.safeParse(body).success).toBe(false)
  })
})

describe("escrowDetailSchema", () => {
  it("accepts the live detail and turns ledgers into numbers", () => {
    const detail = escrowDetailSchema.parse(detailFixture)

    expect(detail.escrow.lastLedgerSeq).toBe(6407085)
    expect(detail.escrow.anomalies).toEqual([])
  })

  it("keeps a wrong type for the deposit check to fail, not the parse", () => {
    const body = {
      ...detailFixture,
      escrow: { ...detailFixture.escrow, type: "multi-release" },
    }

    expect(escrowDetailSchema.parse(body).escrow.type).toBe("multi-release")
  })

  it("reads a deposit of another token with more decimals: it must not break the read", () => {
    const [first] = detailFixture.deposits
    const other = {
      ...first,
      amount: "0.000000000000000001",
      assetInfo: { ...first?.assetInfo, contractId: `C${"A".repeat(55)}` },
    }
    const body = { ...detailFixture, deposits: [first, other] }

    expect(escrowDetailSchema.parse(body).deposits[1]?.amount).toBe(
      "0.000000000000000001"
    )
  })

  it("refuses a deposit with the SDK's asset string instead of assetInfo", () => {
    const deposits = detailFixture.deposits.map((deposit) => ({
      ...deposit,
      assetInfo: undefined,
      asset: "USDC",
    }))
    const body = { ...detailFixture, deposits }

    expect(escrowDetailSchema.safeParse(body).success).toBe(false)
  })
})

describe("onChainEscrowSchema", () => {
  it("reads approvals.target, not approvalsTarget (research §1)", () => {
    const {
      milestones: [milestone],
    } = onChainEscrowSchema.parse(onChainFixture)

    expect(milestone?.approvals.target).toBe(1)
  })

  it.each([Number.NaN, -1, "1"])("refuses the amount %j", (amount) => {
    expect(
      onChainEscrowSchema.safeParse({ ...onChainFixture, amount }).success
    ).toBe(false)
  })
})

describe("escrowBalancesSchema", () => {
  it("refuses a balance sent as a string", () => {
    const body = [
      { address: onChainFixture.contractId, balance: "1", decimals: 7 },
    ]

    expect(escrowBalancesSchema.safeParse(body).success).toBe(false)
  })
})

describe("problemDetailsSchema (TW-API-5)", () => {
  it("accepts the live 404 and needs a code", () => {
    expect(problemDetailsSchema.parse(notFound).code).toBe("ESCROW_NOT_FOUND")
    expect(
      problemDetailsSchema.safeParse({ ...notFound, code: "" }).success
    ).toBe(false)
  })

  it("fits what is stored: a code over 80 characters is refused, a longer trace dropped", () => {
    const long = "X".repeat(81)
    expect(
      problemDetailsSchema.safeParse({ ...notFound, code: "X".repeat(80) })
        .success
    ).toBe(true)
    expect(
      problemDetailsSchema.safeParse({ ...notFound, code: long }).success
    ).toBe(false)
    expect(
      problemDetailsSchema.parse({ ...notFound, traceId: long }).traceId
    ).toBeUndefined()
  })
})

import { describe, expect, it } from "vitest"

import type { DecimalAmount } from "@/types"

import {
  type DepositReads,
  type ExpectedDeposit,
  sellerDeposits,
  verifyDeposit,
} from "./deposit-verification"
import { buildEscrowConfig } from "./escrow-config"

const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"
const CONTRACT = "CACW3XABAGWYLK5DXQXL3FLDCNWEJJLTBET3AHDORFNQ5GCAV5VPE666"
const ORDER = "0195f3a2-7c41-7d2e-9b11-4f6a8c2d9e01"
const amount = (text: string) => text as DecimalAmount

const config = buildEscrowConfig(
  {
    orderId: ORDER,
    sellerAddress: "GSELLER",
    buyerAddress: "GBUYER",
    assetCode: "USDC",
    assetAmount: amount("1.2345678"),
    protocolFeePercent: "0.3",
    platformFeePercent: "1",
  },
  {
    platform: "GPLATFORM",
    settlementResolver: "GRESOLVER",
    admin: "GADMIN",
    arbiter: "GARBITER",
  },
  USDC
)

const expected: ExpectedDeposit = {
  orderId: ORDER,
  contractId: CONTRACT,
  sellerAddress: "GSELLER",
  amount: amount("1.2345678"),
  config,
  fundLedger: 6416200,
}

const seller = (value: string, asset = USDC) => ({
  fromAddress: "GSELLER",
  amount: value,
  assetContractId: asset,
})

/** Everything as it must be: a pass. */
function reads(change: Partial<DepositReads> = {}): DepositReads {
  return {
    indexed: {
      contractId: CONTRACT,
      type: "single-release",
      contractVersion: "v2",
      anomalies: [],
      lastLedgerSeq: 6416200,
      engagementId: ORDER,
    },
    onChain: {
      contractId: CONTRACT,
      engagementId: ORDER,
      amount: amount("1.2345678"),
      platformFee: 1,
      trustline: { address: USDC },
      roles: config.roles,
      milestones: [
        {
          description: "Buyer pays seller off-chain",
          approvals: { target: 1 },
        },
      ],
      dispute: { isDisputed: false, resolved: false },
      released: false,
    },
    balance: amount("1.2345678"),
    deposits: [seller("1.2345678")],
    depositsComplete: true,
    ...change,
  }
}

const base = reads()
const indexed = base.indexed as NonNullable<DepositReads["indexed"]>

describe("verifyDeposit (escrow-integration §7, data-model 'Deposit checks')", () => {
  it("passes when every check passes", () => {
    expect(verifyDeposit(expected, base)).toEqual({
      result: "pass",
      reason: null,
    })
  })

  it.each<[string, Partial<DepositReads>, string, string]>([
    [
      "the chain answers another contract",
      { onChain: { ...base.onChain, contractId: "COTHER" } },
      "failed",
      "CONTRACT_MISMATCH",
    ],
    [
      "the read-model answers another contract",
      { indexed: { ...indexed, contractId: "COTHER" } },
      "failed",
      "CONTRACT_MISMATCH",
    ],
    ["not indexed yet (404)", { indexed: null }, "pending", "NOT_INDEXED"],
    [
      "a lagging indexer, before the fund ledger",
      { indexed: { ...indexed, lastLedgerSeq: 6416199 } },
      "pending",
      "NOT_INDEXED",
    ],
    [
      "anomalies",
      { indexed: { ...indexed, anomalies: [{ code: "X" }] } },
      "failed",
      "ANOMALIES",
    ],
    [
      "another type",
      { indexed: { ...indexed, type: "multi-release" } },
      "failed",
      "WRONG_TYPE",
    ],
    [
      "another contract version",
      { indexed: { ...indexed, contractVersion: "v1" } },
      "failed",
      "WRONG_TYPE",
    ],
    [
      "another engagement",
      { indexed: { ...indexed, engagementId: "another order" } },
      "failed",
      "ENGAGEMENT_MISMATCH",
    ],
    [
      "another receiver on-chain",
      {
        onChain: {
          ...base.onChain,
          roles: { ...config.roles, receiver: "GOTHER" },
        },
      },
      "failed",
      "CONFIG_MISMATCH",
    ],
    [
      "a milestone with another target",
      {
        onChain: {
          ...base.onChain,
          milestones: [
            {
              description: "Buyer pays seller off-chain",
              approvals: { target: 2 },
            },
          ],
        },
      },
      "failed",
      "CONFIG_MISMATCH",
    ],
    [
      "disputed",
      {
        onChain: {
          ...base.onChain,
          dispute: { isDisputed: true, resolved: false },
        },
      },
      "failed",
      "DISPUTED_OR_RELEASED",
    ],
    [
      "resolved",
      {
        onChain: {
          ...base.onChain,
          dispute: { isDisputed: false, resolved: true },
        },
      },
      "failed",
      "DISPUTED_OR_RELEASED",
    ],
    [
      "released",
      { onChain: { ...base.onChain, released: true } },
      "failed",
      "DISPUTED_OR_RELEASED",
    ],
    [
      "a balance one unit short",
      { balance: amount("1.2345677") },
      "pending",
      "BALANCE_SHORT",
    ],
    [
      "seller deposits one unit short",
      { deposits: [seller("1.2345677")] },
      "pending",
      "SELLER_DEPOSITS_SHORT",
    ],
  ])("%s: %s %s", (_, change, result, reason) => {
    expect(verifyDeposit(expected, reads(change))).toEqual({ result, reason })
  })

  it("truncated pages with the seller's deposits already covering the amount: pass (dust cannot stop an order)", () => {
    expect(verifyDeposit(expected, reads({ depositsComplete: false }))).toEqual(
      { result: "pass", reason: null }
    )
  })

  it("truncated pages with the seller's deposits short: pending DEPOSITS_TRUNCATED", () => {
    expect(
      verifyDeposit(
        expected,
        reads({ deposits: [seller("1.2345677")], depositsComplete: false })
      )
    ).toEqual({ result: "pending", reason: "DEPOSITS_TRUNCATED" })
  })

  it("partial funding: pending, never failed", () => {
    expect(
      verifyDeposit(
        expected,
        reads({ balance: amount("0.5"), deposits: [seller("0.5")] })
      )
    ).toEqual({ result: "pending", reason: "BALANCE_SHORT" })
  })

  it("seller deposits in parts add up exactly", () => {
    expect(
      verifyDeposit(
        expected,
        reads({
          deposits: [seller("0.1"), seller("0.2"), seller("0.9345678")],
        })
      ).result
    ).toBe("pass")
  })

  it("third-party funding counts nothing: the balance alone does not pass", () => {
    const stranger = {
      fromAddress: "GSTRANGER",
      amount: "1.2345678",
      assetContractId: USDC,
    }
    expect(verifyDeposit(expected, reads({ deposits: [stranger] }))).toEqual({
      result: "pending",
      reason: "SELLER_DEPOSITS_SHORT",
    })
  })

  it("third-party funding and other tokens block nothing: excess on top still passes", () => {
    const dust = [
      { fromAddress: "GSTRANGER", amount: "0.0000001", assetContractId: USDC },
      {
        fromAddress: "GSELLER",
        amount: "0.000000000000000001",
        assetContractId: "CTOKEN",
      },
      {
        fromAddress: "GSTRANGER",
        amount: "nonsense",
        assetContractId: "CTOKEN",
      },
    ]
    expect(
      verifyDeposit(
        expected,
        reads({
          balance: amount("1.2345679"),
          deposits: [seller("1.2345678"), ...dust],
        })
      )
    ).toEqual({ result: "pass", reason: null })
  })

  it("excess from the seller passes (it is returned later, BR-02)", () => {
    expect(
      verifyDeposit(
        expected,
        reads({ balance: amount("2"), deposits: [seller("2")] })
      ).result
    ).toBe("pass")
  })

  it("seller deposits in another token do not count", () => {
    expect(
      verifyDeposit(
        expected,
        reads({ deposits: [seller("1.2345678", "CTOKEN")] })
      )
    ).toEqual({ result: "pending", reason: "SELLER_DEPOSITS_SHORT" })
  })

  it("a failure wins over lag: anomalies while the balance is short", () => {
    expect(
      verifyDeposit(
        expected,
        reads({
          indexed: { ...indexed, anomalies: ["X"] },
          balance: amount("0"),
        })
      )
    ).toEqual({ result: "failed", reason: "ANOMALIES" })
  })

  it("not indexed: the read-model checks wait, the chain checks still fail", () => {
    expect(
      verifyDeposit(
        expected,
        reads({
          indexed: null,
          onChain: { ...base.onChain, released: true },
        })
      )
    ).toEqual({ result: "failed", reason: "DISPUTED_OR_RELEASED" })
  })
})

describe("sellerDeposits", () => {
  it("sums only the seller's deposits in the escrow asset", () => {
    expect(
      sellerDeposits(
        [
          seller("1"),
          seller("0.0000001"),
          seller("5", "CTOKEN"),
          { fromAddress: "GOTHER", amount: "7", assetContractId: USDC },
        ],
        "GSELLER",
        USDC
      )
    ).toBe("1.0000001")
  })
})

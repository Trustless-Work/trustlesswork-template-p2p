import { describe, expect, it } from "vitest"

import fundEffects from "@/lib/fixtures/horizon-effects-t008-fund.json"
import releaseEffects from "@/lib/fixtures/horizon-effects-t008-release.json"
import withdrawEffects from "@/lib/fixtures/horizon-effects-t008-withdraw.json"

import { calculateSettlement } from "./money"
import {
  depositRowsOf,
  isBalanced,
  type Effect,
  movementsOf,
  type PayoutContext,
  type TrailEntry,
  wholeTransactions,
} from "./money-movements"
import type { DecimalAmount } from "@/types"

// The real T008 escrow 1 (research §3): 0.3 % protocol fee, 1 % platform fee.
const BUYER = "GB7734Z3XAJUTYYNOIFF32LFLZIOCDL4D53XSVFZGH7NTKHW3VK4RT4A"
const SELLER = "GDZSKLQBZ7MU3VOBM4HQ6KXLNCYL7DGF3GYES4CZ2W3BKHZGPK4V576H"
const PLATFORM = "GB7TQW4FBSNVZIWYW5M7DP5Z6JTFTXX7GOWNUGM6JJQ7YX5M2O2GNXEU"
const PROTOCOL = "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF"
const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
const STRANGER = "GDF7DJJ57O2VYMUOOAYGEGCSDXY3YEAQDPE6UGMGYOEF4NVYPJ57QEDX"
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"
const fees = { protocolFeePercent: "0.3", platformFeePercent: "1" }

const release: Effect[] = releaseEffects._embedded.records
const withdraw: Effect[] = withdrawEffects._embedded.records

function context(change: Partial<PayoutContext> = {}): PayoutContext {
  return {
    action: "APPROVE_AND_RELEASE",
    asset: { code: "USDC", issuer: ISSUER },
    buyerAddress: BUYER,
    sellerAddress: SELLER,
    platformAddress: PLATFORM,
    fees,
    orderAmount: "1.2340206" as DecimalAmount,
    ...change,
  }
}

const credit = (account: string, amount: string, code = "USDC") => ({
  type: "account_credited",
  account,
  amount,
  asset_code: code,
  asset_issuer: ISSUER,
})

describe("movementsOf: the recorded T008 effects", () => {
  it("the release: payout, protocol fee and platform fee, to the stroop", () => {
    expect(movementsOf(release, context())).toEqual({
      movements: [
        { kind: "PROTOCOL_FEE", amount: "0.0037020", toAddress: PROTOCOL },
        { kind: "PLATFORM_FEE", amount: "0.0123402", toAddress: PLATFORM },
        { kind: "PAYOUT_TO_BUYER", amount: "1.2179784", toAddress: BUYER },
      ],
    })
    // The same numbers as money.ts gives for the order amount (TW-FEE-5).
    expect(calculateSettlement("1.2340206" as DecimalAmount, fees)).toEqual({
      protocolFee: "0.0037020",
      platformFee: "0.0123402",
      net: "1.2179784",
    })
  })

  it("the withdraw of the excess: the excess to the seller and both fees (G-11)", () => {
    expect(
      movementsOf(withdraw, context({ action: "WITHDRAW_EXCESS" }))
    ).toEqual({
      movements: [
        { kind: "PROTOCOL_FEE", amount: "0.0015000", toAddress: PROTOCOL },
        { kind: "PLATFORM_FEE", amount: "0.0050000", toAddress: PLATFORM },
        { kind: "EXCESS_TO_SELLER", amount: "0.4935061", toAddress: SELLER },
      ],
    })
  })

  it("the fund has no credit out of the escrow", () => {
    expect(movementsOf(fundEffects._embedded.records, context())).toEqual({
      mismatch: "NO_CREDITS",
    })
  })
})

describe("movementsOf: what a stranger or a wrong amount changes", () => {
  it("a credit in another asset in the same effects is ignored", () => {
    const effects = [
      ...release,
      credit("GSTRANGER", "1000", "FAKE"),
      { ...credit(BUYER, "5"), asset_issuer: "GOTHERISSUER" },
    ]
    expect(movementsOf(effects, context())).toEqual(
      movementsOf(release, context())
    )
  })

  it("a credit of 0 moves nothing: ignored, the payout still gives its rows", () => {
    expect(
      movementsOf(
        [...release, credit(STRANGER, "0"), credit(PLATFORM, "0.0000000")],
        context()
      )
    ).toEqual(movementsOf(release, context()))
  })

  it("a recipient that is no address, or an amount the ledger cannot hold → mismatch", () => {
    expect(
      movementsOf([...release, credit("M".repeat(69), "1")], context())
    ).toEqual({ mismatch: "MALFORMED_CREDIT" })
    expect(
      movementsOf(
        [credit(BUYER, "9999999999999"), credit(BUYER, "9999999999999")],
        context()
      )
    ).toEqual({ mismatch: "MALFORMED_CREDIT" })
    expect(
      movementsOf(
        [credit(BUYER, "9999999999999"), credit(SELLER, "9999999999999")],
        context({ action: "RESOLVE_DISPUTE" })
      )
    ).toEqual({ mismatch: "MALFORMED_CREDIT" })
  })

  it("an unknown recipient in the order's asset → mismatch", () => {
    expect(
      movementsOf([...release, credit(STRANGER, "0.0000001")], context())
    ).toEqual({ mismatch: "UNKNOWN_RECIPIENT" })
  })

  it("a platform fee off by one stroop → mismatch", () => {
    const effects = release.map((effect) =>
      effect.type === "account_credited" && effect.account === PLATFORM
        ? { ...effect, amount: "0.0123401" }
        : effect
    )
    expect(movementsOf(effects, context())).toEqual({
      mismatch: "PLATFORM_FEE",
    })
  })

  it("a protocol fee off by one stroop → mismatch", () => {
    const effects = release.map((effect) =>
      effect.type === "account_credited" && effect.account === PROTOCOL
        ? { ...effect, amount: "0.0037021" }
        : effect
    )
    expect(movementsOf(effects, context())).toMatchObject({
      mismatch: expect.any(String),
    })
  })

  it("a payout to the seller on a release → mismatch", () => {
    expect(
      movementsOf(
        release,
        context({ buyerAddress: SELLER, sellerAddress: BUYER })
      )
    ).toEqual({ mismatch: "UNKNOWN_RECIPIENT" })
  })

  it("no platform wallet in the settings → mismatch, never a guess", () => {
    expect(movementsOf(release, context({ platformAddress: null }))).toEqual({
      mismatch: "UNKNOWN_RECIPIENT",
    })
  })

  it("a release whose gross is not the order's amount, to the stroop → mismatch (FR-015)", () => {
    for (const orderAmount of ["1.2340205", "1.2340207", "50"]) {
      expect(
        movementsOf(
          release,
          context({ orderAmount: orderAmount as DecimalAmount })
        )
      ).toEqual({ mismatch: "GROSS" })
    }
    // Only a release pays the order's amount: a withdraw or a resolve pays what is left.
    for (const action of ["WITHDRAW_EXCESS", "RESOLVE_DISPUTE"] as const) {
      expect(
        movementsOf(
          action === "WITHDRAW_EXCESS" ? withdraw : release,
          context({ action, orderAmount: "50" as DecimalAmount })
        )
      ).toHaveProperty("movements")
    }
  })

  it("a missing fee → mismatch", () => {
    const effects = release.filter(
      (effect) =>
        !(effect.type === "account_credited" && effect.account === PROTOCOL)
    )
    expect(movementsOf(effects, context())).toMatchObject({
      mismatch: expect.any(String),
    })
  })
})

describe("movementsOf: a resolve", () => {
  // 2 USDC distributed: fees on the whole, as the release and the withdraw.
  const settled = calculateSettlement("2" as DecimalAmount, fees)
  const feeCredits = [
    credit(PROTOCOL, settled.protocolFee),
    credit(PLATFORM, settled.platformFee),
  ]

  it("for the seller: everything returns to them", () => {
    expect(
      movementsOf(
        [...feeCredits, credit(SELLER, settled.net)],
        context({ action: "RESOLVE_DISPUTE" })
      )
    ).toMatchObject({
      movements: expect.arrayContaining([
        { kind: "RETURN_TO_SELLER", amount: settled.net, toAddress: SELLER },
      ]),
    })
  })

  it("for the buyer with an excess: the seller's share is excess", () => {
    expect(
      movementsOf(
        [...feeCredits, credit(BUYER, "1.5"), credit(SELLER, "0.474")],
        context({ action: "RESOLVE_DISPUTE" })
      )
    ).toMatchObject({
      movements: expect.arrayContaining([
        { kind: "PAYOUT_TO_BUYER", amount: "1.5000000", toAddress: BUYER },
        { kind: "EXCESS_TO_SELLER", amount: "0.4740000", toAddress: SELLER },
      ]),
    })
  })
})

const entry = (change: Partial<TrailEntry> = {}): TrailEntry => ({
  fromAddress: SELLER,
  amount: "1.7340267",
  txHash: "95751e2e7bb8d7bee06d3c808a705edbdb4efbcf6dffd214aa899efb572c8957",
  ledgerSeq: 6416166,
  ledgerClosedAt: "2026-12-24T09:28:09.000Z",
  assetInfo: { contractId: USDC_SAC },
  ...change,
})

const depositRowsOfRows = (...args: Parameters<typeof depositRowsOf>) =>
  depositRowsOf(...args).rows

describe("depositRowsOf", () => {
  it("the T008 deposit → one DEPOSIT row", () => {
    expect(depositRowsOfRows([entry()], USDC_SAC)).toEqual([
      {
        kind: "DEPOSIT",
        amount: "1.7340267",
        fromAddress: SELLER,
        txHash: entry().txHash,
        ledgerSeq: 6416166,
        occurredAt: new Date("2026-12-24T09:28:09.000Z"),
      },
    ])
  })

  it("a third party's deposit of the order's asset is a row; a foreign token never", () => {
    const { rows, leftOut } = depositRowsOf(
      [
        entry({
          fromAddress: PROTOCOL,
          amount: "0.1",
          txHash: "a".repeat(64),
        }),
        entry({
          amount: "1000",
          txHash: "b".repeat(64),
          assetInfo: { contractId: "CFAKE" },
        }),
        entry({ amount: "0.000000000000000001", txHash: "c".repeat(64) }),
      ],
      USDC_SAC
    )
    expect(
      rows.map(({ fromAddress, amount }) => [fromAddress, amount])
    ).toEqual([[PROTOCOL, "0.1000000"]])
    // The foreign token is quiet; an amount of the order's asset that no row can hold is reported.
    expect(leftOut).toEqual([
      { txHash: "c".repeat(64), reason: "MALFORMED_AMOUNT" },
    ])
  })

  it("a deposit of 0 (valid on Stellar, anyone can send it) is never a row, and is not reported", () => {
    const { rows, leftOut } = depositRowsOf(
      [
        entry(),
        entry({ fromAddress: STRANGER, amount: "0", txHash: "e".repeat(64) }),
        entry({
          fromAddress: STRANGER,
          amount: "0.0000000",
          txHash: "f".repeat(64),
        }),
      ],
      USDC_SAC
    )
    expect(rows.map(({ txHash }) => txHash)).toEqual([entry().txHash])
    expect(leftOut).toEqual([])
  })

  it("a sum the ledger cannot hold, or a close time that is no date: no row, reported", () => {
    const { rows, leftOut } = depositRowsOf(
      [
        entry(),
        entry({ amount: "9999999999999", txHash: "1".repeat(64) }),
        entry({ amount: "9999999999999", txHash: "1".repeat(64) }),
        entry({ ledgerClosedAt: "yesterday", txHash: "2".repeat(64) }),
      ],
      USDC_SAC
    )
    expect(rows.map(({ txHash }) => txHash)).toEqual([entry().txHash])
    expect(leftOut).toEqual([
      { txHash: "2".repeat(64), reason: "NO_DATE" },
      { txHash: "1".repeat(64), reason: "OUT_OF_RANGE" },
    ])
  })

  it("a depositor that is no address: no row, reported, and blocks nothing", () => {
    const { rows, leftOut } = depositRowsOf(
      [entry(), entry({ fromAddress: "M".repeat(69), txHash: "d".repeat(64) })],
      USDC_SAC
    )
    expect(rows.map(({ txHash }) => txHash)).toEqual([entry().txHash])
    expect(leftOut).toEqual([
      { txHash: "d".repeat(64), reason: "NOT_AN_ADDRESS" },
    ])
  })

  it("entries of one transaction are summed exactly into one row", () => {
    const rows = depositRowsOfRows(
      [
        entry({ fromAddress: SELLER, amount: "0.1" }),
        entry({ fromAddress: BUYER, amount: "0.2" }),
      ],
      USDC_SAC
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ amount: "0.3000000", fromAddress: BUYER })
  })
})

describe("wholeTransactions", () => {
  const trail = [
    entry({ ledgerSeq: 30, txHash: "c".repeat(64) }),
    entry({ ledgerSeq: 20, txHash: "b".repeat(64) }),
    entry({ ledgerSeq: 10, txHash: "a".repeat(64) }),
    entry({ ledgerSeq: 10, txHash: "a".repeat(64) }),
  ]

  it("with pages left unread, leaves out the last ledger read: it may continue", () => {
    expect(
      wholeTransactions(trail, true).map(({ ledgerSeq }) => ledgerSeq)
    ).toEqual([30, 20])
  })

  it("read to the end: everything", () => {
    expect(wholeTransactions(trail, false)).toEqual(trail)
  })

  it("a later full read adds what was left out, and never changes a recorded sum", () => {
    const firstPage = trail.slice(0, 3)
    const recorded = depositRowsOfRows(
      wholeTransactions(firstPage, true),
      USDC_SAC
    )
    const full = depositRowsOfRows(wholeTransactions(trail, false), USDC_SAC)
    for (const row of recorded) {
      expect(full.find(({ txHash }) => txHash === row.txHash)).toEqual(row)
    }
    expect(full.find(({ txHash }) => txHash === "a".repeat(64))?.amount).toBe(
      "3.4680534"
    )
    expect(recorded.some(({ txHash }) => txHash === "a".repeat(64))).toBe(false)
  })
})

describe("isBalanced (#57 T027)", () => {
  const row = (
    kind: Parameters<typeof isBalanced>[0][number]["kind"],
    amount: string
  ) => ({
    kind,
    amount: amount as DecimalAmount,
  })
  // The T008 escrow (research §3): one deposit, a release and a withdraw, every fee recorded.
  const t008 = [
    row("DEPOSIT", "1.7340267"),
    row("PAYOUT_TO_BUYER", "1.2179784"),
    row("PROTOCOL_FEE", "0.0037020"),
    row("PLATFORM_FEE", "0.0123402"),
    row("EXCESS_TO_SELLER", "0.4935061"),
    row("PROTOCOL_FEE", "0.0015000"),
    row("PLATFORM_FEE", "0.0050000"),
  ]

  it("balances the T008 numbers to the stroop", () => {
    expect(isBalanced(t008)).toBe(true)
  })

  it("is short without the withdraw's fee rows (G-11)", () => {
    expect(isBalanced(t008.slice(0, -2))).toBe(false)
  })

  it("is off by one stroop", () => {
    expect(isBalanced([...t008, row("DEPOSIT", "0.0000001")])).toBe(false)
  })

  it("balances nothing in and nothing out", () => {
    expect(isBalanced([])).toBe(true)
  })
})

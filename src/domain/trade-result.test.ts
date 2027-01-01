import { describe, expect, it } from "vitest"

import { cancelResultOf, type ResultRow, tradeResultOf } from "./trade-result"
import type { DecimalAmount } from "@/types"

const RELEASE = "a".repeat(64)
const EXCESS = "b".repeat(64)
const FUND = "c".repeat(64)
const ORDER = "50" as DecimalAmount

const row = (
  kind: ResultRow["kind"],
  amount: string,
  txHash = RELEASE
): ResultRow => ({ kind, amount: amount as DecimalAmount, txHash })

const released = [
  row("PAYOUT_TO_BUYER", "49.3500000"),
  row("PROTOCOL_FEE", "0.1500000"),
  row("PLATFORM_FEE", "0.5000000"),
]

describe("tradeResultOf", () => {
  it("FR-030: gross, both fees and net from the rows of the release, to the stroop", () => {
    const result = tradeResultOf(
      ORDER,
      [row("DEPOSIT", "50", FUND), ...released],
      [{ action: "FUND", txHash: FUND }]
    )
    expect(result).toEqual({
      gross: "50.0000000",
      protocolFee: "0.1500000",
      platformFee: "0.5000000",
      net: "49.3500000",
      excessReturned: "0.0000000",
      transactions: [
        { action: "FUND", txHash: FUND },
        { action: "APPROVE_AND_RELEASE", txHash: RELEASE },
      ],
    })
  })

  it("keeps exact decimals that a float would lose", () => {
    const result = tradeResultOf(
      "0.3" as DecimalAmount,
      [row("PAYOUT_TO_BUYER", "0.1000001"), row("PROTOCOL_FEE", "0.1999999")],
      []
    )
    expect(result).toMatchObject({
      gross: "0.3000000",
      net: "0.1000001",
      platformFee: "0.0000000",
    })
  })

  it("lists the release once when the app sent it", () => {
    const { transactions } = tradeResultOf(ORDER, released, [
      { action: "APPROVE_AND_RELEASE", txHash: RELEASE },
    ])
    expect(transactions).toEqual([
      { action: "APPROVE_AND_RELEASE", txHash: RELEASE },
    ])
  })

  it("adds the excess returned to the seller, and its transaction", () => {
    const result = tradeResultOf(
      ORDER,
      [
        ...released,
        row("EXCESS_TO_SELLER", "2.4", EXCESS),
        row("PROTOCOL_FEE", "0.0075", EXCESS),
      ],
      []
    )
    expect(result).toMatchObject({
      gross: "50.0000000",
      excessReturned: "2.4000000",
      transactions: [
        { action: "APPROVE_AND_RELEASE", txHash: RELEASE },
        { action: "WITHDRAW_EXCESS", txHash: EXCESS },
      ],
    })
  })

  it.each([
    ["no rows yet", []],
    ["only the deposit", [row("DEPOSIT", "50", FUND)]],
    ["a fee missing from the sum", released.slice(0, 2)],
    [
      "a payout that does not add up",
      [row("PAYOUT_TO_BUYER", "49"), ...released.slice(1)],
    ],
    ["two releases", [...released, row("PAYOUT_TO_BUYER", "1", EXCESS)]],
    ["a fee twice", [...released, row("PLATFORM_FEE", "0")]],
  ])("shows no amount with %s", (_, rows) => {
    const result = tradeResultOf(ORDER, rows, [])
    expect(result).toMatchObject({
      gross: null,
      protocolFee: null,
      platformFee: null,
      net: null,
    })
  })
})

describe("cancelResultOf (F-06 contract §4)", () => {
  const DISPUTE = "d".repeat(64)
  const RESOLVE = "e".repeat(64)
  const LATE = "f".repeat(64)
  // E1 of research §3: 1.2440206 returned through the resolver.
  const returned = [
    row("RETURN_TO_SELLER", "1.2278484", RESOLVE),
    row("PROTOCOL_FEE", "0.0037320", RESOLVE),
    row("PLATFORM_FEE", "0.0124402", RESOLVE),
  ]
  const ours = [
    { action: "DISPUTE", txHash: DISPUTE },
    { action: "RESOLVE_DISPUTE", txHash: RESOLVE },
  ]

  it("gross is what left the escrow, net what the seller received, from the return's rows", () => {
    expect(
      cancelResultOf(
        RESOLVE,
        [row("DEPOSIT", "1.2440206", FUND), ...returned],
        ours
      )
    ).toEqual({
      gross: "1.2440206",
      protocolFee: "0.0037320",
      platformFee: "0.0124402",
      net: "1.2278484",
      excessReturned: "0.0000000",
      transactions: ours,
    })
  })

  it("lists the return when the app did not send it (the arbiter's, or adopted)", () => {
    const { transactions } = cancelResultOf(RESOLVE, returned, [])
    expect(transactions).toEqual([
      { action: "RESOLVE_DISPUTE", txHash: RESOLVE },
    ])
  })

  it("keeps a later return on the closed order apart: in excessReturned, never in the amounts", () => {
    const result = cancelResultOf(
      RESOLVE,
      [
        ...returned,
        row("RETURN_TO_SELLER", "0.0197400", LATE),
        row("PROTOCOL_FEE", "0.0000600", LATE),
        row("PLATFORM_FEE", "0.0002000", LATE),
        row("EXCESS_TO_SELLER", "0.0197400", EXCESS),
        row("PROTOCOL_FEE", "0.0000600", EXCESS),
      ],
      [...ours, { action: "DISPUTE", txHash: "9".repeat(64) }]
    )
    expect(result).toMatchObject({
      gross: "1.2440206",
      net: "1.2278484",
      excessReturned: "0.0394800",
    })
    expect(result.transactions.slice(3)).toEqual([
      { action: "RESOLVE_DISPUTE", txHash: LATE },
      { action: "WITHDRAW_EXCESS", txHash: EXCESS },
    ])
  })

  it("a late return on an order cancelled with no return: no amounts, only the excess", () => {
    const result = cancelResultOf(
      null,
      [
        row("RETURN_TO_SELLER", "0.0197400", LATE),
        row("PROTOCOL_FEE", "0.00006", LATE),
      ],
      []
    )
    expect(result).toEqual({
      gross: null,
      protocolFee: null,
      platformFee: null,
      net: null,
      excessReturned: "0.0197400",
      transactions: [{ action: "RESOLVE_DISPUTE", txHash: LATE }],
    })
  })

  it.each([
    ["nothing returned", null, []],
    ["the return's rows not there yet", RESOLVE, []],
    ["a fee without a return", RESOLVE, returned.slice(1)],
    [
      "two returns in one transaction",
      RESOLVE,
      [...returned, row("RETURN_TO_SELLER", "0.1", RESOLVE)],
    ],
    [
      "a fee twice",
      RESOLVE,
      [...returned, row("PLATFORM_FEE", "0.0000001", RESOLVE)],
    ],
    [
      "a payout to the buyer in it",
      RESOLVE,
      [...returned, row("PAYOUT_TO_BUYER", "1", RESOLVE)],
    ],
    ["a return of 0", RESOLVE, [row("RETURN_TO_SELLER", "0", RESOLVE)]],
  ] as const)("shows no amount with %s", (_, returnHash, rows) => {
    expect(cancelResultOf(returnHash, rows, [])).toMatchObject({
      gross: null,
      protocolFee: null,
      platformFee: null,
      net: null,
      excessReturned: "0.0000000",
    })
  })
})

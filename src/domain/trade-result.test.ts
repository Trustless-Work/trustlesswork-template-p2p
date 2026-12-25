import { describe, expect, it } from "vitest"

import { type ResultRow, tradeResultOf } from "./trade-result"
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

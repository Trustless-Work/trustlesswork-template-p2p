import { describe, expect, it } from "vitest"

import { ORDER_STATES } from "./order"
import type { DecimalAmount } from "@/types"

import {
  EXCESS_WATCH_DAYS,
  excessFromRows,
  MIN_EXCESS,
  shouldReturnExcess,
} from "./excess"

const amount = (text: string) => text as DecimalAmount
const CLOSED = new Date("2026-12-20T10:00:00.000Z")
const DAY = 24 * 3600_000
const completed = { state: "COMPLETED" as const, closedAt: CLOSED }

describe("constants (OD-B22, OD-B23)", () => {
  it("returns from 0.01 and watches for 7 days", () => {
    expect(MIN_EXCESS).toBe("0.01")
    expect(EXCESS_WATCH_DAYS).toBe(7)
  })
})

describe("excessFromRows", () => {
  it("is the deposits minus the payout, excess returns and fees", () => {
    expect(
      excessFromRows([
        { kind: "DEPOSIT", amount: amount("1") },
        { kind: "DEPOSIT", amount: amount("0.05") },
        { kind: "PAYOUT_TO_BUYER", amount: amount("0.987") },
        { kind: "PROTOCOL_FEE", amount: amount("0.003") },
        { kind: "PLATFORM_FEE", amount: amount("0.01") },
      ])
    ).toBe("0.0500000")
  })

  it("is zero once the excess and its fees are rows", () => {
    expect(
      excessFromRows([
        { kind: "DEPOSIT", amount: amount("1.05") },
        { kind: "PAYOUT_TO_BUYER", amount: amount("0.987") },
        { kind: "PROTOCOL_FEE", amount: amount("0.003") },
        { kind: "PLATFORM_FEE", amount: amount("0.01") },
        { kind: "EXCESS_TO_SELLER", amount: amount("0.04935") },
        { kind: "PROTOCOL_FEE", amount: amount("0.00015") },
        { kind: "PLATFORM_FEE", amount: amount("0.0005") },
      ])
    ).toBe("0.0000000")
  })

  it("counts a return to the seller as money out", () => {
    expect(
      excessFromRows([
        { kind: "DEPOSIT", amount: amount("1") },
        { kind: "RETURN_TO_SELLER", amount: amount("1") },
      ])
    ).toBe("0.0000000")
  })

  it("is never negative, and zero without rows", () => {
    expect(
      excessFromRows([{ kind: "PAYOUT_TO_BUYER", amount: amount("1") }])
    ).toBe("0.0000000")
    expect(excessFromRows([])).toBe("0.0000000")
  })
})

describe("shouldReturnExcess (FR-017, FR-018, FR-020)", () => {
  const now = new Date(CLOSED.getTime() + DAY)

  it.each([
    ["0.0099999", false],
    ["0.01", true],
    ["0.0100000", true],
    ["0.05", true],
    ["0", false],
  ])("excess %s → %s", (excess, expected) => {
    expect(shouldReturnExcess(amount(excess), completed, now)).toBe(expected)
  })

  it.each([
    ["at the close", 0, true],
    ["exactly 7 days after", 7 * DAY, true],
    ["1 ms after 7 days", 7 * DAY + 1, false],
    ["8 days after", 8 * DAY, false],
  ])("%s → %s", (_, elapsed, expected) => {
    expect(
      shouldReturnExcess(
        amount("1"),
        completed,
        new Date(CLOSED.getTime() + elapsed)
      )
    ).toBe(expected)
  })

  it.each(ORDER_STATES.filter((state) => state !== "COMPLETED"))(
    "never from %s",
    (state) => {
      expect(
        shouldReturnExcess(amount("1"), { state, closedAt: CLOSED }, now)
      ).toBe(false)
    }
  )

  it("never without a close time", () => {
    expect(
      shouldReturnExcess(
        amount("1"),
        { state: "COMPLETED", closedAt: null },
        now
      )
    ).toBe(false)
  })
})

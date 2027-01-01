import { describe, expect, it } from "vitest"

import {
  type CancelledOrder,
  isCounted,
  PAUSE_LOOKBACK_MS,
  pausedUntil,
} from "./buyer-pause"

const HOUR = 3_600_000
const T0 = new Date("2027-01-01T10:00:00.000Z").getTime()

/** A counted cancellation accepted `hours` after T0. */
const counted = (
  hours: number,
  overrides: Partial<CancelledOrder> = {}
): CancelledOrder => ({
  role: "buyer",
  reachedCustody: true,
  reason: "BUYER_CANCELLATION",
  settlementIntentAt: new Date(T0 + hours * HOUR),
  ...overrides,
})

const at = (hours: number) => new Date(T0 + hours * HOUR)

describe("isCounted (FR-012, OD-B24)", () => {
  it.each([
    ["the buyer's cancellation after custody", {}, true],
    ["a payment timeout", { reason: "PAYMENT_TIMEOUT" }, true],
    ["a cancellation in CREATED", { reachedCustody: false }, false],
    ["as seller", { role: "seller" }, false],
    ["the seller's cancellation", { reason: "SELLER_CANCELLATION" }, false],
    ["a deposit timeout", { reason: "DEPOSIT_TIMEOUT" }, false],
    ["the arbiter's decision", { reason: "ARBITER_FOR_SELLER" }, false],
    ["no settlement time", { settlementIntentAt: null }, false],
  ] as const)("%s → %s", (_, overrides, expected) => {
    expect(isCounted(counted(0, overrides))).toBe(expected)
  })
})

describe("pausedUntil (T020, OD-B24)", () => {
  it("3 counted within 24 h → until the third + 24 h", () => {
    const orders = [counted(0), counted(1), counted(2)]

    expect(pausedUntil(orders, at(2))).toEqual(at(26))
    expect(pausedUntil(orders, at(25.99))).toEqual(at(26))
  })

  it("ends at the third + 24 h exactly: not paused then", () => {
    const orders = [counted(0), counted(1), counted(2)]

    expect(pausedUntil(orders, new Date(at(26).getTime() - 1000))).toEqual(
      at(26)
    )
    expect(pausedUntil(orders, at(26))).toBeNull()
  })

  it("2 counted → null", () => {
    expect(pausedUntil([counted(0), counted(1)], at(1))).toBeNull()
  })

  it("3 with the first and the third exactly 24 h apart still pause", () => {
    expect(pausedUntil([counted(0), counted(12), counted(24)], at(24))).toEqual(
      at(48)
    )
  })

  it("3 over 24 h + 1 ms → null", () => {
    const third = counted(0, {
      settlementIntentAt: new Date(T0 + 24 * HOUR + 1),
    })

    expect(pausedUntil([counted(0), counted(12), third], at(25))).toBeNull()
  })

  it("never counts CREATED, seller or deposit-timeout cancellations", () => {
    const orders = [
      counted(0),
      counted(1),
      counted(2, { reachedCustody: false }),
      counted(2, { role: "seller" }),
      counted(2, { reason: "SELLER_CANCELLATION" }),
      counted(2, { reason: "DEPOSIT_TIMEOUT" }),
    ]

    expect(pausedUntil(orders, at(2))).toBeNull()
  })

  it("orders the times itself, and the latest run of 3 sets the end", () => {
    const orders = [
      counted(30),
      counted(2),
      counted(0),
      counted(1),
      counted(29),
    ]

    // 0, 1, 2 → until 26 (over at 30); 1, 2, 29 and 2, 29, 30 span more than 24 h.
    expect(pausedUntil(orders, at(30))).toBeNull()
    expect(pausedUntil([...orders, counted(31)], at(31))).toEqual(at(55))
  })

  it("the lookback covers a first cancellation 48 h ago", () => {
    expect(PAUSE_LOOKBACK_MS).toBe(48 * HOUR)
  })
})

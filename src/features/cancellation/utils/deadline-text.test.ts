import { describe, expect, it } from "vitest"

import {
  consequenceText,
  phaseOf,
  WARNING_MS,
  warningAnnouncement,
} from "./deadline-text"

describe("phaseOf", () => {
  it("FR-034: the warning starts at 5:00 left, not at 5:00 + 1 ms", () => {
    expect(phaseOf(WARNING_MS + 1)).toBe("calm")
    expect(phaseOf(WARNING_MS)).toBe("warning")
    expect(phaseOf(1)).toBe("warning")
    expect(phaseOf(0)).toBe("over")
    expect(phaseOf(null)).toBeNull()
  })
})

describe("consequenceText", () => {
  it.each([
    [
      "CREATED",
      "buyer",
      "If the USDC is not deposited in time, the order is cancelled.",
    ],
    [
      "CREATED",
      "seller",
      "If the USDC is not deposited in time, the order is cancelled.",
    ],
    [
      "IN_CUSTODY",
      "buyer",
      "If you do not mark paid in time, the order is cancelled and the USDC returns to the seller, minus fees.",
    ],
    [
      "IN_CUSTODY",
      "seller",
      "If the buyer does not mark paid in time, the order is cancelled and your USDC returns, minus fees.",
    ],
    [
      "PAYMENT_MARKED",
      "buyer",
      "If the seller does not confirm in time, the order goes to dispute and an arbiter decides.",
    ],
    [
      "PAYMENT_MARKED",
      "seller",
      "If you do not confirm in time, the order goes to dispute and an arbiter decides.",
    ],
  ] as const)("FR-033: in %s the %s reads the end", (state, role, text) => {
    expect(consequenceText(state, role, "USDC")).toBe(text)
  })

  it.each([
    ["IN_DISPUTE", "buyer"],
    ["COMPLETED", "seller"],
    ["CANCELLED", "buyer"],
    ["IN_DISPUTE", "arbiter"],
  ] as const)("no limit waits in %s for the %s", (state, role) => {
    expect(consequenceText(state, role, "USDC")).toBeNull()
  })
})

describe("warningAnnouncement", () => {
  it("FR-042: the paying buyer hears the plain warning once", () => {
    expect(warningAnnouncement("IN_CUSTODY", "buyer", "USDC")).toBe(
      'Time is almost up. If you already paid, press "I have paid" now. After the limit the USDC returns to the seller and you can no longer open a dispute.'
    )
  })

  it("the others hear the time and what happens at the end", () => {
    expect(warningAnnouncement("IN_CUSTODY", "seller", "USDC")).toBe(
      "Time is almost up: less than 5 minutes left. If the buyer does not mark paid in time, the order is cancelled and your USDC returns, minus fees."
    )
  })
})

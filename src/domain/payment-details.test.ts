import { describe, expect, it } from "vitest"

import { ORDER_STATES } from "./order"
import { canBuyerSeeDetails, paymentReference } from "./payment-details"

describe("canBuyerSeeDetails", () => {
  it.each(ORDER_STATES)("OD-B09, OD-B21: %s", (state) => {
    expect(canBuyerSeeDetails(state)).toBe(
      ["IN_CUSTODY", "PAYMENT_MARKED", "IN_DISPUTE"].includes(state)
    )
  })

  it("BR-01: never before the deposit", () => {
    expect(canBuyerSeeDetails("CREATED")).toBe(false)
  })
})

describe("paymentReference", () => {
  // The same 48-bit timestamp (created in the same millisecond), different random ends.
  const first = "01a2aa36-1f2e-7abc-8def-0123c0ffee01"
  const second = "01a2aa36-1f2e-7abc-8def-0123c0ffee02"

  it("FR-005: the last 8 hex characters, upper case, as XXXX-XXXX", () => {
    expect(paymentReference(first)).toBe("C0FF-EE01")
  })

  it("FR-005: orders created in the same millisecond get different references", () => {
    expect(paymentReference(first)).not.toBe(paymentReference(second))
  })

  it("FR-005: nothing of the timestamp part", () => {
    // Timestamp part only digits, random end only letters.
    const id = "01234567-8901-7234-8567-89abcdefabcd"

    expect(paymentReference(id)).toBe("CDEF-ABCD")
    expect(paymentReference(id)).not.toMatch(/\d/)
  })
})

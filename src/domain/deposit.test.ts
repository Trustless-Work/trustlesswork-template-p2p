import { describe, expect, it } from "vitest"

import { type DepositOrder, nextDepositStep } from "./deposit"
import { ORDER_STATES } from "./order"

const DEADLINE = new Date("2030-01-01T12:00:00.000Z")
const BEFORE = new Date(DEADLINE.getTime() - 1)

const created: DepositOrder = {
  state: "CREATED",
  depositDeadlineAt: DEADLINE,
  settlementIntent: null,
}
const tx = (action: string, status: string) => ({ action, status })

describe("nextDepositStep (data-model 'Deposit steps')", () => {
  it.each(ORDER_STATES.filter((state) => state !== "CREATED"))(
    "not CREATED (%s): none, whatever the transactions",
    (state) => {
      expect(
        nextDepositStep(
          { ...created, state },
          true,
          [tx("FUND", "SUBMITTED")],
          BEFORE
        )
      ).toBeNull()
    }
  )

  it("a SUBMITTED transaction: WAIT, also after the deadline and while settling", () => {
    for (const action of ["DEPLOY", "FUND"]) {
      expect(
        nextDepositStep(created, false, [tx(action, "SUBMITTED")], BEFORE)
      ).toBe("WAIT")
      expect(
        nextDepositStep(created, true, [tx(action, "SUBMITTED")], DEADLINE)
      ).toBe("WAIT")
      expect(
        nextDepositStep(
          { ...created, settlementIntent: "SELLER_CANCELLATION" },
          true,
          [tx(action, "SUBMITTED")],
          BEFORE
        )
      ).toBe("WAIT")
    }
  })

  it("a CONFIRMED fund: VERIFY, also after the deadline", () => {
    const transactions = [tx("DEPLOY", "CONFIRMED"), tx("FUND", "CONFIRMED")]
    expect(nextDepositStep(created, true, transactions, BEFORE)).toBe("VERIFY")
    expect(nextDepositStep(created, true, transactions, DEADLINE)).toBe(
      "VERIFY"
    )
  })

  it("the deadline passed, or settling: none", () => {
    expect(nextDepositStep(created, false, [], DEADLINE)).toBeNull()
    expect(
      nextDepositStep(created, true, [tx("DEPLOY", "CONFIRMED")], DEADLINE)
    ).toBeNull()
    expect(
      nextDepositStep(
        { ...created, settlementIntent: "SELLER_CANCELLATION" },
        false,
        [],
        BEFORE
      )
    ).toBeNull()
  })

  it("no escrow: DEPLOY, also after a deploy that expired, failed or is waiting for its signature", () => {
    expect(nextDepositStep(created, false, [], BEFORE)).toBe("DEPLOY")
    for (const status of ["BUILT", "EXPIRED", "FAILED"]) {
      expect(
        nextDepositStep(created, false, [tx("DEPLOY", status)], BEFORE)
      ).toBe("DEPLOY")
    }
  })

  it("a confirmed deploy whose escrow is not recorded yet: WAIT, never a second deploy", () => {
    expect(
      nextDepositStep(created, false, [tx("DEPLOY", "CONFIRMED")], BEFORE)
    ).toBe("WAIT")
  })

  it("an escrow without a confirmed fund: FUND, also after a fund that expired or failed", () => {
    const deployed = tx("DEPLOY", "CONFIRMED")
    expect(nextDepositStep(created, true, [deployed], BEFORE)).toBe("FUND")
    for (const status of ["BUILT", "EXPIRED", "FAILED"]) {
      expect(
        nextDepositStep(created, true, [deployed, tx("FUND", status)], BEFORE)
      ).toBe("FUND")
    }
  })
})

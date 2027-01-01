import { describe, expect, it } from "vitest"

import { DECLARATION_TEXT, DECLARATION_VERSION } from "./cancellation"
import {
  isDeclared,
  mayNoticeStillMove,
  mayStillGiveCustody,
  type PendingNotice,
} from "./cancellation-rules"
import type { OrderToMove } from "./order-state-machine"

describe("the declaration (FR-031)", () => {
  it("is the v1 text", () => {
    expect(DECLARATION_TEXT).toBe(
      "I have not sent any money to the seller for this order."
    )
    expect(DECLARATION_VERSION).toBe("v1")
  })

  it("counts only ticked, with the current version", () => {
    expect(isDeclared({ accepted: true, textVersion: "v1" })).toBe(true)
  })

  it.each([
    ["none", undefined],
    ["unticked", { accepted: false, textVersion: "v1" }],
    ["an older version", { accepted: true, textVersion: "v0" }],
    ["an unknown version", { accepted: true, textVersion: "V1" }],
    ["an empty version", { accepted: true, textVersion: "" }],
  ])("%s is no declaration (FR-002)", (_, declaration) => {
    expect(isDeclared(declaration)).toBe(false)
  })
})

describe("mayStillGiveCustody (FR-004, FR-008)", () => {
  it.each([
    ["not judged yet", null, true],
    ["passed, not moved yet", { result: "pass", reason: null }, true],
    ["not indexed yet", { result: "pending", reason: "NOT_INDEXED" }, true],
    ["unreadable now", { result: "pending", reason: "UNREADABLE" }, true],
    [
      "deposits cut by dust",
      { result: "pending", reason: "DEPOSITS_TRUNCATED" },
      true,
    ],
    [
      "a partial deposit",
      { result: "pending", reason: "BALANCE_SHORT" },
      false,
    ],
    [
      "the seller's deposits short",
      { result: "pending", reason: "SELLER_DEPOSITS_SHORT" },
      false,
    ],
    ["a failed check", { result: "failed", reason: "CONFIG_MISMATCH" }, false],
  ] as const)("%s → %s", (_, check, expected) => {
    expect(mayStillGiveCustody(check)).toBe(expected)
  })
})

describe("mayNoticeStillMove (FR-010)", () => {
  const deadline = new Date("2027-01-01T12:00:00Z")
  const order: OrderToMove = {
    state: "IN_CUSTODY",
    buyerId: "buyer",
    sellerId: "seller",
    depositDeadlineAt: new Date("2027-01-01T11:00:00Z"),
    paymentDeadlineAt: deadline,
    confirmationDeadlineAt: null,
    settlementIntent: null,
  }
  const before = new Date(deadline.getTime() - 1)
  const notice: PendingNotice = {
    signerRole: "BUYER",
    submittedAt: before,
    ledgerSeq: 100,
  }

  it("the buyer's, sent before the deadline, after custody: may still move", () => {
    expect(mayNoticeStillMove(order, notice, 90, before)).toBe(true)
  })

  it("also once the deadline passed, when it was sent in time (the timeout waits)", () => {
    const later = new Date(deadline.getTime() + 60_000)
    expect(mayNoticeStillMove(order, notice, 90, later)).toBe(true)
  })

  it("also under an accepted settlement: judged as if none were", () => {
    const settling = { ...order, settlementIntent: "PAYMENT_TIMEOUT" as const }
    expect(mayNoticeStillMove(settling, notice, 90, before)).toBe(true)
  })

  it.each([
    ["in custody's ledger (the network's order is not stored)", 100],
    ["with no custody proof recorded", null],
  ])("%s: may still move", (_, custody) => {
    expect(mayNoticeStillMove(order, notice, custody, before)).toBe(true)
  })

  it.each<[string, Partial<PendingNotice>, Date]>([
    ["sent at the deadline", { submittedAt: deadline }, before],
    [
      "sent after the deadline",
      { submittedAt: new Date(deadline.getTime() + 1) },
      before,
    ],
    [
      "adopted (no send time) once the deadline passed",
      { submittedAt: null },
      deadline,
    ],
    ["signed by the seller", { signerRole: "SELLER" }, before],
    ["signed by the platform", { signerRole: "PLATFORM" }, before],
    ["landed before custody's ledger", { ledgerSeq: 89 }, before],
  ])("%s: refused for good", (_, change, now) => {
    expect(mayNoticeStillMove(order, { ...notice, ...change }, 90, now)).toBe(
      false
    )
  })

  it("adopted (no send time) before the deadline: may still move", () => {
    expect(
      mayNoticeStillMove(order, { ...notice, submittedAt: null }, 90, before)
    ).toBe(true)
  })
})

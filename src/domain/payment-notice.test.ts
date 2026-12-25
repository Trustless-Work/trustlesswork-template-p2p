import { describe, expect, it } from "vitest"

import markPaid from "@/lib/fixtures/rpc-transaction-mark-paid.json"
import { readInvocation } from "@/lib/stellar-transaction"

import type { ContractCall } from "./outside-action"
import { isNoticeBuild, noticeEvidence } from "./payment-notice"

/** The T014 testnet notice that Trustless Work built: evidence "e2e". */
const BUILT = readInvocation(markPaid.result.envelopeXdr) as ContractCall
const BUYER = "GCE436RDOFJHMKWMOH3O5BVQH4VAPAJZNQXVJUAK5LXJJDGSJ2AUZD6M"
const SELLER = "GAGX4PNOJYU7MPE5W2RFWM3UXPPZN4RVZLJHXJDZ4T3NOA5DWBZC4M3Q"
const escrow = {
  contractId: "CCI5HXLZMFX4E5EMODHAZVKL7E4UXIXVFJ7PFFKACQZTIYEJ45YLZC65",
  buyerAddress: BUYER,
  sellerAddress: SELLER,
}
const withUpdate = (update: Record<string, unknown>): ContractCall => ({
  ...BUILT,
  args: [[update], BUYER],
})
const UPDATE = {
  milestone_index: 0,
  new_evidence: "e2e",
  new_status: "payment_marked",
}

describe("noticeEvidence", () => {
  it("is the receipt's id behind a fixed prefix, nothing else", () => {
    expect(noticeEvidence("01a2aa36-0000-7000-8000-000000000001")).toBe(
      "p2p-evidence:01a2aa36-0000-7000-8000-000000000001"
    )
  })
})

describe("isNoticeBuild (FR-007, FR-009)", () => {
  it("accepts the real build with exactly its evidence", () => {
    expect(isNoticeBuild(BUILT, escrow, "e2e")).toBe(true)
  })

  it("accepts a notice without evidence only when none is expected", () => {
    const none = withUpdate({ ...UPDATE, new_evidence: null })
    expect(isNoticeBuild(none, escrow, null)).toBe(true)
    expect(isNoticeBuild(none, escrow, "e2e")).toBe(false)
    expect(isNoticeBuild(BUILT, escrow, null)).toBe(false)
  })

  it("refuses any other evidence than the expected one", () => {
    expect(isNoticeBuild(BUILT, escrow, noticeEvidence("other"))).toBe(false)
  })

  it("refuses an update that carries more than the three fields", () => {
    expect(
      isNoticeBuild(withUpdate({ ...UPDATE, extra: "x" }), escrow, "e2e")
    ).toBe(false)
  })

  it("refuses another contract, signer, milestone, status or function", () => {
    expect(
      isNoticeBuild(
        BUILT,
        { ...escrow, contractId: `C${"A".repeat(55)}` },
        "e2e"
      )
    ).toBe(false)
    expect(
      isNoticeBuild(BUILT, { ...escrow, buyerAddress: SELLER }, "e2e")
    ).toBe(false)
    expect(
      isNoticeBuild(
        withUpdate({ ...UPDATE, milestone_index: 1 }),
        escrow,
        "e2e"
      )
    ).toBe(false)
    expect(
      isNoticeBuild(
        withUpdate({ ...UPDATE, new_status: "done" }),
        escrow,
        "e2e"
      )
    ).toBe(false)
    expect(
      isNoticeBuild(
        { ...BUILT, functionName: "approve_milestone" },
        escrow,
        "e2e"
      )
    ).toBe(false)
  })

  it("refuses an envelope that is not one contract call", () => {
    expect(isNoticeBuild(null, escrow, null)).toBe(false)
  })
})

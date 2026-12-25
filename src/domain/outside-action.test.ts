import { describe, expect, it } from "vitest"

import type { OrderState } from "./order"
import {
  classifyOutsideAction,
  F13_VERIFIED_STEPS,
  isPartyDisputeVerified,
  type OutsideAction,
  type OutsideEffect,
  type SignerRole,
  signerRoleOf,
  type VerifiedStep,
} from "./outside-action"

const DEADLINE = new Date("2030-01-01T12:00:00.000Z")
const BEFORE = new Date(DEADLINE.getTime() - 1)
const AFTER = new Date(DEADLINE.getTime() + 1)

const ADDRESSES = {
  buyer: "GBHA3WRJAJSKEDFKFDX7Z6XO6LHOAFOQGHUJPNXJ4YR4P5XNKQ3E7NOS",
  seller: "GAGX4PNOJYU7MPE5W2RFWM3UXPPZN4RVZLJHXJDZ4T3NOA5DWBZC4M3Q",
  arbiter: "GCARBITERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  platform: "GB7TQWPLATFORMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  settlementResolver: "GCRESOLVERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  admin: "GCADMINAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  stranger: "GDF7DJJ57O2VYMUOOAYGEGCSDXY3YEAQDPE6UGMGYOEF4NVYPJ57QEDX",
} satisfies Record<SignerRole, string>

const WALLETS = {
  platform: ADDRESSES.platform,
  settlementResolver: ADDRESSES.settlementResolver,
  admin: ADDRESSES.admin,
  arbiter: ADDRESSES.arbiter,
}

const ALL_EFFECTS: readonly OutsideEffect[] = [
  "DEPOSIT",
  "TTL_EXTENSION",
  "APPROVAL",
  "MARK_PAID",
  "DISPUTE",
  "APPROVE_AND_RELEASE",
  "RESOLVE_DISPUTE",
  "WITHDRAW_EXCESS",
  "ESCROW_CHANGED",
]
const ALL_STATES: readonly OrderState[] = [
  "CREATED",
  "IN_CUSTODY",
  "PAYMENT_MARKED",
  "IN_DISPUTE",
  "COMPLETED",
  "CANCELLED",
]

function classify(
  effect: OutsideEffect,
  signer: SignerRole,
  state: OrderState,
  {
    at = BEFORE,
    verifiers = F13_VERIFIED_STEPS,
    wallets = WALLETS,
  }: {
    at?: Date
    verifiers?: ReadonlySet<VerifiedStep>
    wallets?: OutsideAction["wallets"]
  } = {}
) {
  return classifyOutsideAction({
    effect,
    signerAddress: ADDRESSES[signer],
    order: {
      state,
      buyerId: "buyer-id",
      sellerId: "seller-id",
      buyerAddress: ADDRESSES.buyer,
      sellerAddress: ADDRESSES.seller,
      settlementIntent: null,
      depositDeadlineAt: DEADLINE,
      paymentDeadlineAt: DEADLINE,
      confirmationDeadlineAt: DEADLINE,
    },
    wallets,
    at,
    verifiers,
  })
}

/** Every effect, in every state, early and late. */
function everyCase(signer: SignerRole) {
  return ALL_EFFECTS.flatMap((effect) =>
    ALL_STATES.flatMap((state) =>
      [BEFORE, AFTER].map((at) => ({
        effect,
        state,
        verdict: classify(effect, signer, state, { at }),
      }))
    )
  )
}

const isAlert = (verdict: object) => "alert" in verdict
const isHold = (verdict: object) => "hold" in verdict && verdict.hold === true

describe("signerRoleOf", () => {
  it("names each role from the frozen and platform addresses", () => {
    for (const [role, address] of Object.entries(ADDRESSES)) {
      expect(
        signerRoleOf(
          address,
          { buyerAddress: ADDRESSES.buyer, sellerAddress: ADDRESSES.seller },
          WALLETS
        )
      ).toBe(role)
    }
  })

  it("without the escrow settings only the parties hold a role", () => {
    const parties = {
      buyerAddress: ADDRESSES.buyer,
      sellerAddress: ADDRESSES.seller,
    }
    expect(signerRoleOf(ADDRESSES.admin, parties, null)).toBe("stranger")
    expect(signerRoleOf(ADDRESSES.seller, parties, null)).toBe("seller")
  })
})

describe("who can cause what (research §7)", () => {
  it("a stranger: never an alert, never a hold, whatever they sign", () => {
    for (const { verdict } of everyCase("stranger")) {
      expect(isAlert(verdict)).toBe(false)
      expect(verdict).not.toHaveProperty("accept")
    }
  })

  it("a stranger's deposit, any token, and TTL extension are skipped as anyone's", () => {
    expect(classify("DEPOSIT", "stranger", "IN_CUSTODY")).toEqual({
      skip: "ANYONE_CAN",
    })
    expect(classify("TTL_EXTENSION", "stranger", "COMPLETED")).toEqual({
      skip: "ANYONE_CAN",
    })
    expect(classify("RESOLVE_DISPUTE", "stranger", "IN_DISPUTE")).toEqual({
      skip: "FOREIGN_ACTOR",
    })
  })

  it("the buyer: never a hold, in any state, at any time", () => {
    const cases = everyCase("buyer")
    for (const { verdict } of cases) expect(isHold(verdict)).toBe(false)
    expect(cases.some(({ verdict }) => isAlert(verdict))).toBe(true)
  })

  it("the buyer: a status change out of time is an alert, no hold", () => {
    expect(classify("MARK_PAID", "buyer", "IN_CUSTODY", { at: AFTER })).toEqual(
      { alert: "OUTSIDE_ACTION_NOT_ALLOWED", hold: false }
    )
  })

  it("the buyer: a status change out of state is an alert, no hold", () => {
    expect(classify("MARK_PAID", "buyer", "PAYMENT_MARKED")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: false,
    })
  })

  it("the buyer: a dispute outside the allowed states is an alert, no hold", () => {
    expect(classify("DISPUTE", "buyer", "CREATED")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: false,
    })
  })

  it("the seller: a dispute outside the allowed states is an alert, no hold", () => {
    expect(classify("DISPUTE", "seller", "IN_DISPUTE")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: false,
    })
  })

  it("the seller: holds only by releasing their own funds", () => {
    for (const { effect, verdict } of everyCase("seller")) {
      if (isHold(verdict)) expect(effect).toBe("APPROVE_AND_RELEASE")
    }
  })

  it("the seller: an early release (before the payment notice) is an alert and a hold", () => {
    expect(classify("APPROVE_AND_RELEASE", "seller", "IN_CUSTODY")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: true,
    })
  })

  it("the arbiter: a resolve outside the rules is an alert and a hold", () => {
    expect(classify("RESOLVE_DISPUTE", "arbiter", "IN_CUSTODY")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: true,
    })
    expect(classify("WITHDRAW_EXCESS", "arbiter", "COMPLETED")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: true,
    })
  })

  it("the platform's keys: any action is an alert and a hold", () => {
    for (const key of ["platform", "settlementResolver", "admin"] as const) {
      for (const { effect, verdict } of everyCase(key)) {
        if (effect === "DEPOSIT" || effect === "TTL_EXTENSION") {
          expect(verdict).toEqual({ skip: "ANYONE_CAN" })
        } else {
          expect(verdict).toEqual({
            alert:
              effect === "ESCROW_CHANGED"
                ? "ESCROW_CHANGED"
                : "PLATFORM_KEY_OUTSIDE_APP",
            hold: true,
          })
        }
      }
    }
  })
})

describe("classifyOutsideAction", () => {
  it("accepts a party's dispute in custody or after the notice (F-13 verifier)", () => {
    for (const signer of ["buyer", "seller"] as const) {
      for (const state of ["IN_CUSTODY", "PAYMENT_MARKED"] as const) {
        expect(classify("DISPUTE", signer, state, { at: AFTER })).toEqual({
          accept: "PARTY_DISPUTE",
        })
      }
    }
  })

  it("an allowed step without its verifier is unverified, held only if money moved", () => {
    expect(classify("MARK_PAID", "buyer", "IN_CUSTODY")).toEqual({
      alert: "OUTSIDE_ACTION_UNVERIFIED",
      hold: false,
    })
    expect(classify("APPROVE_AND_RELEASE", "seller", "PAYMENT_MARKED")).toEqual(
      { alert: "OUTSIDE_ACTION_UNVERIFIED", hold: true }
    )
    expect(classify("RESOLVE_DISPUTE", "arbiter", "IN_DISPUTE")).toEqual({
      alert: "OUTSIDE_ACTION_UNVERIFIED",
      hold: true,
    })
    expect(
      classify("DISPUTE", "buyer", "IN_CUSTODY", { verifiers: new Set() })
    ).toEqual({ alert: "OUTSIDE_ACTION_UNVERIFIED", hold: false })
  })

  it("accepts the F-05 steps once their verifiers are registered", () => {
    const verifiers = new Set<VerifiedStep>([
      "MARK_PAID",
      "APPROVE_AND_RELEASE",
    ])
    expect(classify("MARK_PAID", "buyer", "IN_CUSTODY", { verifiers })).toEqual(
      { accept: "PAYMENT_NOTICE" }
    )
    expect(
      classify("APPROVE_AND_RELEASE", "seller", "PAYMENT_MARKED", { verifiers })
    ).toEqual({ accept: "SELLER_CONFIRMATION" })
    expect(
      classify("APPROVE_AND_RELEASE", "seller", "PAYMENT_MARKED", {
        verifiers,
        at: AFTER,
      })
    ).toEqual({ alert: "OUTSIDE_ACTION_NOT_ALLOWED", hold: true })
  })

  it("a dispute while a cancellation settles is not allowed", () => {
    const verdict = classifyOutsideAction({
      effect: "DISPUTE",
      signerAddress: ADDRESSES.buyer,
      order: {
        state: "IN_CUSTODY",
        buyerId: "buyer-id",
        sellerId: "seller-id",
        buyerAddress: ADDRESSES.buyer,
        sellerAddress: ADDRESSES.seller,
        settlementIntent: "PAYMENT_TIMEOUT",
        depositDeadlineAt: DEADLINE,
        paymentDeadlineAt: DEADLINE,
        confirmationDeadlineAt: DEADLINE,
      },
      wallets: WALLETS,
      at: AFTER,
      verifiers: F13_VERIFIED_STEPS,
    })
    expect(verdict).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: false,
    })
  })

  it("an approval alone by a party is skipped", () => {
    expect(classify("APPROVAL", "seller", "PAYMENT_MARKED")).toEqual({
      skip: "APPROVAL_ALONE",
    })
  })

  it("a change of the escrow is an alert; held unless a party is named", () => {
    expect(classify("ESCROW_CHANGED", "arbiter", "IN_CUSTODY")).toEqual({
      alert: "ESCROW_CHANGED",
      hold: true,
    })
    expect(classify("ESCROW_CHANGED", "buyer", "IN_CUSTODY")).toEqual({
      alert: "ESCROW_CHANGED",
      hold: false,
    })
  })

  it("a step that the signer's role cannot take is not allowed", () => {
    expect(classify("RESOLVE_DISPUTE", "buyer", "IN_DISPUTE")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: false,
    })
    expect(classify("MARK_PAID", "seller", "IN_CUSTODY")).toEqual({
      alert: "OUTSIDE_ACTION_NOT_ALLOWED",
      hold: false,
    })
  })

  it("without the escrow settings our keys are strangers: skipped", () => {
    expect(
      classify("WITHDRAW_EXCESS", "admin", "COMPLETED", { wallets: null })
    ).toEqual({ skip: "FOREIGN_ACTOR" })
  })
})

describe("isPartyDisputeVerified", () => {
  const disputed = { dispute: { isDisputed: true, resolved: false } }
  it("needs the escrow to read disputed", () => {
    expect(isPartyDisputeVerified(disputed, "buyer")).toBe(true)
    expect(isPartyDisputeVerified(disputed, "seller")).toBe(true)
    expect(
      isPartyDisputeVerified(
        { dispute: { isDisputed: false, resolved: false } },
        "buyer"
      )
    ).toBe(false)
  })

  it("accepts a dispute already resolved: a resolve clears isDisputed (testnet read)", () => {
    const resolved = { dispute: { isDisputed: false, resolved: true } }
    expect(isPartyDisputeVerified(resolved, "buyer")).toBe(true)
    expect(isPartyDisputeVerified(resolved, "seller")).toBe(true)
  })

  it("needs a party as the signer", () => {
    expect(isPartyDisputeVerified(disputed, "platform")).toBe(false)
    expect(isPartyDisputeVerified(disputed, "stranger")).toBe(false)
  })
})

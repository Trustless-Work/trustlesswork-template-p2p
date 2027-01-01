import { describe, expect, it } from "vitest"

import type { OrderState } from "./order"
import {
  classifyOutsideAction,
  type ContractCall,
  F13_VERIFIED_STEPS,
  isMarkPaidInvocation,
  isOrderedStep,
  isPartyDisputeVerified,
  isReleaseFinal,
  isReleaseInvocation,
  isReleaseVerified,
  type LandedCall,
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
      expect(classify("DISPUTE", signer, "IN_CUSTODY", { at: BEFORE })).toEqual(
        { accept: "PARTY_DISPUTE" }
      )
      expect(
        classify("DISPUTE", signer, "PAYMENT_MARKED", { at: AFTER })
      ).toEqual({ accept: "PARTY_DISPUTE" })
    }
  })

  it("OD-B25: a wallet dispute sent in custody at or after the payment deadline → alert, no hold", () => {
    for (const signer of ["buyer", "seller"] as const) {
      for (const at of [DEADLINE, AFTER]) {
        expect(classify("DISPUTE", signer, "IN_CUSTODY", { at })).toEqual({
          alert: "OUTSIDE_ACTION_NOT_ALLOWED",
          hold: false,
        })
      }
    }
  })

  it("an allowed step without its verifier is unverified, held only if money moved", () => {
    const verifiers = new Set<VerifiedStep>(["DISPUTE"])
    expect(classify("MARK_PAID", "buyer", "IN_CUSTODY", { verifiers })).toEqual(
      { alert: "OUTSIDE_ACTION_UNVERIFIED", hold: false }
    )
    expect(
      classify("APPROVE_AND_RELEASE", "seller", "PAYMENT_MARKED", { verifiers })
    ).toEqual({ alert: "OUTSIDE_ACTION_UNVERIFIED", hold: true })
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

describe("F13_VERIFIED_STEPS (F-05, FR-033)", () => {
  it("verifies the dispute, the notice and the release, and accepts them by default", () => {
    expect([...F13_VERIFIED_STEPS].sort()).toEqual([
      "APPROVE_AND_RELEASE",
      "DISPUTE",
      "MARK_PAID",
    ])
    expect(classify("MARK_PAID", "buyer", "IN_CUSTODY")).toEqual({
      accept: "PAYMENT_NOTICE",
    })
    expect(classify("APPROVE_AND_RELEASE", "seller", "PAYMENT_MARKED")).toEqual(
      { accept: "SELLER_CONFIRMATION" }
    )
  })

  it("a late notice is not allowed and never holds: a buyer's signature moves no money", () => {
    expect(classify("MARK_PAID", "buyer", "IN_CUSTODY", { at: AFTER })).toEqual(
      { alert: "OUTSIDE_ACTION_NOT_ALLOWED", hold: false }
    )
  })
})

describe("isOrderedStep (FR-036)", () => {
  it("only a party's or the arbiter's step waits for the steps before it", () => {
    expect(isOrderedStep("MARK_PAID", "buyer")).toBe(true)
    expect(isOrderedStep("APPROVE_AND_RELEASE", "seller")).toBe(true)
    expect(isOrderedStep("DISPUTE", "seller")).toBe(true)
    expect(isOrderedStep("RESOLVE_DISPUTE", "arbiter")).toBe(true)
    expect(isOrderedStep("MARK_PAID", "seller")).toBe(false)
    expect(isOrderedStep("APPROVAL", "seller")).toBe(false)
    expect(isOrderedStep("ESCROW_CHANGED", "admin")).toBe(false)
    expect(isOrderedStep("DISPUTE", "platform")).toBe(false)
    expect(isOrderedStep("DISPUTE", "stranger")).toBe(false)
  })
})

describe("chain verifiers of the F-05 steps (T002)", () => {
  const CONTRACT = "CCI5HXLZMFX4E5EMODHAZVKL7E4UXIXVFJ7PFFKACQZTIYEJ45YLZC65"
  const PROTOCOL = "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF"
  const escrow = {
    contractId: CONTRACT,
    buyerAddress: ADDRESSES.buyer,
    sellerAddress: ADDRESSES.seller,
  }
  const landed = (
    call: Partial<ContractCall> | null,
    successful = true
  ): LandedCall => ({
    successful,
    call: call && {
      source: ADDRESSES.buyer,
      contractId: CONTRACT,
      functionName: "change_milestone_status",
      args: [],
      ...call,
    },
  })
  const update = (fields: Record<string, unknown> = {}) => ({
    milestone_index: 0,
    new_status: "payment_marked",
    new_evidence: "p2p-evidence:01a2aa36-0000-7000-8000-000000000001",
    ...fields,
  })
  const notice = (overrides: Partial<ContractCall> = {}) =>
    landed({ args: [[update()], ADDRESSES.buyer], ...overrides })
  const releaseCall = (overrides: Partial<ContractCall> = {}) =>
    landed({
      source: ADDRESSES.seller,
      functionName: "approve_and_release_milestones",
      args: [ADDRESSES.seller, PROTOCOL, [0]],
      ...overrides,
    })
  const chain = ({
    released = true,
    approvedBy = [ADDRESSES.seller],
  }: { released?: boolean; approvedBy?: string[] } = {}) => ({
    released,
    milestones: [{ approvals: { approvedBy } }],
  })

  describe("isMarkPaidInvocation", () => {
    it("accepts the buyer's milestone 0 → payment_marked, with or without evidence", () => {
      expect(isMarkPaidInvocation(notice(), escrow)).toBe(true)
      expect(
        isMarkPaidInvocation(
          notice({ args: [[update({ new_evidence: null })], ADDRESSES.buyer] }),
          escrow
        )
      ).toBe(true)
    })

    it.each(["seller", "arbiter", "platform", "stranger"] as const)(
      "refuses a status change sent by the %s",
      (role) => {
        const by = ADDRESSES[role]
        expect(
          isMarkPaidInvocation(
            notice({ source: by, args: [[update()], by] }),
            escrow
          )
        ).toBe(false)
        // The buyer as the argument does not help when someone else sent it.
        expect(isMarkPaidInvocation(notice({ source: by }), escrow)).toBe(false)
      }
    )

    it.each([
      [
        "another status string",
        [[update({ new_status: "paid" })], ADDRESSES.buyer],
      ],
      [
        "another milestone",
        [[update({ milestone_index: 1 })], ADDRESSES.buyer],
      ],
      ["two updates", [[update(), update()], ADDRESSES.buyer]],
      ["no update", [[], ADDRESSES.buyer]],
      ["another service provider", [[update()], ADDRESSES.seller]],
      ["a missing argument", [[update()]]],
      ["updates that are not a list", [update(), ADDRESSES.buyer]],
    ])("refuses %s", (_, args) => {
      expect(isMarkPaidInvocation(notice({ args }), escrow)).toBe(false)
    })

    it("refuses another contract, another function, a failed or undecodable transaction", () => {
      expect(
        isMarkPaidInvocation(notice({ contractId: "COTHER" }), escrow)
      ).toBe(false)
      expect(
        isMarkPaidInvocation(notice({ functionName: "dispute_escrow" }), escrow)
      ).toBe(false)
      expect(
        isMarkPaidInvocation(
          landed({ args: [[update()], ADDRESSES.buyer] }, false),
          escrow
        )
      ).toBe(false)
      expect(isMarkPaidInvocation(landed(null), escrow)).toBe(false)
    })
  })

  describe("isReleaseInvocation, isReleaseFinal and isReleaseVerified", () => {
    it("verifies the seller's approve-and-release [0] once the escrow reads released with their approval", () => {
      expect(isReleaseInvocation(releaseCall(), escrow)).toBe(true)
      expect(isReleaseFinal(chain(), ADDRESSES.seller)).toBe(true)
      expect(isReleaseVerified(releaseCall(), chain(), escrow)).toBe(true)
    })

    it.each(["buyer", "arbiter", "platform", "stranger"] as const)(
      "refuses a release sent by the %s",
      (role) => {
        const by = ADDRESSES[role]
        expect(
          isReleaseInvocation(
            releaseCall({ source: by, args: [by, PROTOCOL, [0]] }),
            escrow
          )
        ).toBe(false)
        expect(isReleaseInvocation(releaseCall({ source: by }), escrow)).toBe(
          false
        )
      }
    )

    it.each([
      ["another signer argument", [ADDRESSES.buyer, PROTOCOL, [0]]],
      ["another milestone", [ADDRESSES.seller, PROTOCOL, [1]]],
      ["two milestones", [ADDRESSES.seller, PROTOCOL, [0, 0]]],
      ["no milestone", [ADDRESSES.seller, PROTOCOL, []]],
      ["a missing argument", [ADDRESSES.seller, [0]]],
    ])("refuses %s", (_, args) => {
      expect(isReleaseInvocation(releaseCall({ args }), escrow)).toBe(false)
      expect(isReleaseVerified(releaseCall({ args }), chain(), escrow)).toBe(
        false
      )
    })

    it("refuses another contract, function, or a failed transaction", () => {
      expect(
        isReleaseInvocation(releaseCall({ contractId: "COTHER" }), escrow)
      ).toBe(false)
      expect(
        isReleaseInvocation(
          releaseCall({ functionName: "release_funds" }),
          escrow
        )
      ).toBe(false)
      expect(
        isReleaseInvocation(
          landed(
            {
              source: ADDRESSES.seller,
              functionName: "approve_and_release_milestones",
              args: [ADDRESSES.seller, PROTOCOL, [0]],
            },
            false
          ),
          escrow
        )
      ).toBe(false)
    })

    it("is not final until released, and only with the seller's approval", () => {
      expect(isReleaseFinal(chain({ released: false }), ADDRESSES.seller)).toBe(
        false
      )
      expect(isReleaseFinal(chain({ approvedBy: [] }), ADDRESSES.seller)).toBe(
        false
      )
      expect(
        isReleaseFinal(
          chain({ approvedBy: [ADDRESSES.buyer] }),
          ADDRESSES.seller
        )
      ).toBe(false)
      expect(
        isReleaseFinal({ released: true, milestones: [] }, ADDRESSES.seller)
      ).toBe(false)
      expect(
        isReleaseVerified(releaseCall(), chain({ released: false }), escrow)
      ).toBe(false)
    })
  })
})

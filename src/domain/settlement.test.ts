import { describe, expect, it } from "vitest"

import { readInvocation } from "@/lib/stellar-transaction"
import type { DecimalAmount } from "@/types"

import { TRUSTLESS_WORK_FEE_ADDRESS } from "./escrow-config"
import type { ContractCall } from "./outside-action"
import {
  disputeReason,
  isPlatformDisputeInvocation,
  isResolveToSellerInvocation,
  nextSettlementStep,
  type SettlementChain,
  type SettlementFacts,
} from "./settlement"

const amount = (text: string) => text as DecimalAmount

// Landed on testnet in the F-06 research (2027-01-01, research.md §2), read from Horizon: public
// chain data, signed envelopes. E1 dispute a4ba46bf…8560, E1 resolve 604d0e1b…4b46 (1.2440206 to
// the seller), E5 dispute 204e019d…0708 (`CONFIRMATION_TIMEOUT`).
const E1_DISPUTE =
  "AAAAAgAAAAB/OFuFDJtcoti3WfG/ufJmWd7/M6zaGZ5KYfxfrNO0ZgAAPaQAYeWuAAAAAgAAAAEAAAAAAAAAAAAAAABrN/3WAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAAB0RIsU9LTYRA9ZbsaPk1yLs+sNk9u+mtjZhaowvXwnMQAAAAOZGlzcHV0ZV9lc2Nyb3cAAAAAAAIAAAASAAAAAAAAAAB/OFuFDJtcoti3WfG/ufJmWd7/M6zaGZ5KYfxfrNO0ZgAAAA4AAAAWQ0FOQ0VMTEFUSU9OIGUyZS1mMDYtMQAAAAAAAQAAAAAAAAAAAAAAAdESLFPS02EQPWW7Gj5Nci7PrDZPbvprY2YWqML18JzEAAAADmRpc3B1dGVfZXNjcm93AAAAAAACAAAAEgAAAAAAAAAAfzhbhQybXKLYt1nxv7nyZlne/zOs2hmeSmH8X6zTtGYAAAAOAAAAFkNBTkNFTExBVElPTiBlMmUtZjA2LTEAAAAAAAAAAAABAAAAAAAAAAIAAAAGAAAAAdESLFPS02EQPWW7Gj5Nci7PrDZPbvprY2YWqML18JzEAAAAFAAAAAEAAAAHIKzqSHWtH6ObU46SLyVhtd92hcr+hxlY6HaT5tJZucMAAAABAAAABgAAAAHREixT0tNhED1luxo+TXIuz6w2T276a2NmFqjC9fCcxAAAABAAAAABAAAAAQAAAA8AAAAGRXNjcm93AAAAAAABAA/xBgAAAAAAAAXEAAAAAAAAPUAAAAABrNO0ZgAAAEBRFEsBM6QAkD3aW/VdNO23p0TtkDLE2G+t+So0QQEmeR+LAzbcZ5IB31VeSMW6mLRtyxqsc3MjljfSLk0usZIO"
const E1_RESOLVE =
  "AAAAAgAAAADTKaswORsNtRH/FKz73rVPHNzauUDVAtRe6miWZCJ8/AAAWX4AYeWvAAAABwAAAAEAAAAAAAAAAAAAAABrN/3mAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAAB0RIsU9LTYRA9ZbsaPk1yLs+sNk9u+mtjZhaowvXwnMQAAAAPcmVzb2x2ZV9kaXNwdXRlAAAAAAMAAAASAAAAAAAAAADTKaswORsNtRH/FKz73rVPHNzauUDVAtRe6miWZCJ8/AAAABIAAAAAAAAAAMa/82zcnW8ZvDuAqnQCB+Dd+JEobtPjoZfO6OhvdIzIAAAAEQAAAAEAAAABAAAAEgAAAAAAAAAAQ/PE4+Ea/5flPxP53xuyvOqYmReuUYkJ1ohIACMXamkAAAAKAAAAAAAAAAAAAAAAAL3SjgAAAAEAAAAAAAAAAAAAAAHREixT0tNhED1luxo+TXIuz6w2T276a2NmFqjC9fCcxAAAAA9yZXNvbHZlX2Rpc3B1dGUAAAAAAwAAABIAAAAAAAAAANMpqzA5Gw21Ef8UrPvetU8c3Nq5QNUC1F7qaJZkInz8AAAAEgAAAAAAAAAAxr/zbNydbxm8O4CqdAIH4N34kShu0+Ohl87o6G90jMgAAAARAAAAAQAAAAEAAAASAAAAAAAAAABD88Tj4Rr/l+U/E/nfG7K86piZF65RiQnWiEgAIxdqaQAAAAoAAAAAAAAAAAAAAAAAvdKOAAAAAAAAAAEAAAAAAAAAAwAAAAYAAAABUEXNXsBymnaP1a0CUFhS308Cjc6DDlrFIgm6SEg7LwEAAAAUAAAAAQAAAAYAAAAB0RIsU9LTYRA9ZbsaPk1yLs+sNk9u+mtjZhaowvXwnMQAAAAUAAAAAQAAAAcgrOpIda0fo5tTjpIvJWG133aFyv6HGVjodpPm0lm5wwAAAAYAAAABAAAAAEPzxOPhGv+X5T8T+d8bsrzqmJkXrlGJCdaISAAjF2ppAAAAAVVTREMAAAAAQj59BfLsr7/sGSshWj8b6WrtuNjnAlSr40E+AgfeVrIAAAABAAAAAH84W4UMm1yi2LdZ8b+58mZZ3v8zrNoZnkph/F+s07RmAAAAAVVTREMAAAAAQj59BfLsr7/sGSshWj8b6WrtuNjnAlSr40E+AgfeVrIAAAABAAAAAMa/82zcnW8ZvDuAqnQCB+Dd+JEobtPjoZfO6OhvdIzIAAAAAVVTREMAAAAAQj59BfLsr7/sGSshWj8b6WrtuNjnAlSr40E+AgfeVrIAAAAGAAAAAVBFzV7Acpp2j9WtAlBYUt9PAo3Ogw5axSIJukhIOy8BAAAAEAAAAAEAAAACAAAADwAAAAdCYWxhbmNlAAAAABIAAAAB0RIsU9LTYRA9ZbsaPk1yLs+sNk9u+mtjZhaowvXwnMQAAAABAAAABgAAAAHREixT0tNhED1luxo+TXIuz6w2T276a2NmFqjC9fCcxAAAABAAAAABAAAAAQAAAA8AAAAGRXNjcm93AAAAAAABAAAABgAAAAHREixT0tNhED1luxo+TXIuz6w2T276a2NmFqjC9fCcxAAAABAAAAABAAAAAQAAAA8AAAAKUmVlbnRyYW5jeQAAAAAAAQAbxOQAAAFcAAAIAAAAAAAAAFkaAAAAAWQifPwAAABA/IxmwD4ACpYu9Rl7a89iZb6us9luWdI1SAneDw3/UAF/M1sCf/hArJRIt0UPLeOY/bmEHG26CzP5H9zqeUIbCQ=="
const E5_DISPUTE =
  "AAAAAgAAAAB/OFuFDJtcoti3WfG/ufJmWd7/M6zaGZ5KYfxfrNO0ZgAARcgAYeWuAAAABAAAAAEAAAAAAAAAAAAAAABrN/8qAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABr5u2MQqMDJjBR4h0G5YwDcpqXpQZtsk/HxCOMgILl6YAAAAOZGlzcHV0ZV9lc2Nyb3cAAAAAAAIAAAASAAAAAAAAAAB/OFuFDJtcoti3WfG/ufJmWd7/M6zaGZ5KYfxfrNO0ZgAAAA4AAAAeQ09ORklSTUFUSU9OX1RJTUVPVVQgZTJlLWYwNi01AAAAAAABAAAAAAAAAAAAAAABr5u2MQqMDJjBR4h0G5YwDcpqXpQZtsk/HxCOMgILl6YAAAAOZGlzcHV0ZV9lc2Nyb3cAAAAAAAIAAAASAAAAAAAAAAB/OFuFDJtcoti3WfG/ufJmWd7/M6zaGZ5KYfxfrNO0ZgAAAA4AAAAeQ09ORklSTUFUSU9OX1RJTUVPVVQgZTJlLWYwNi01AAAAAAAAAAAAAQAAAAAAAAACAAAABgAAAAGvm7YxCowMmMFHiHQbljANympelBm2yT8fEI4yAguXpgAAABQAAAABAAAAByCs6kh1rR+jm1OOki8lYbXfdoXK/ocZWOh2k+bSWbnDAAAAAQAAAAYAAAABr5u2MQqMDJjBR4h0G5YwDcpqXpQZtsk/HxCOMgILl6YAAAAQAAAAAQAAAAEAAAAPAAAABkVzY3JvdwAAAAAAAQAP8zQAAAAAAAAFzAAAAAAAAEVkAAAAAazTtGYAAABAwNA8CI6vdFvFk9pSXQ1V23Vd9Ucd7Evk98T7xFl+C8vB0Bhmp51Y5xc9aggVc14w4Vy6rRR30tNxTC1YQtBWAw=="

const PLATFORM = "GB7TQW4FBSNVZIWYW5M7DP5Z6JTFTXX7GOWNUGM6JJQ7YX5M2O2GNXEU"
const RESOLVER = "GDJSTKZQHENQ3NIR74KKZ666WVHRZXG2XFANKAWUL3VGRFTEEJ6PYGPJ"
const SELLER = "GBB7HRHD4ENP7F7FH4J7TXY3WK6OVGEZC6XFDCIJ22EEQABDC5VGSCBP"
const E1 = "CDIRELCT2LJWCEB5MW5RUPSNOIXM7LBWJ5XPU23DMYLKRQXV6COMJML4"
const E5 = "CCXZXNRRBKGAZGGBI6EHIG4WGAG4U2S6SQM3NSJ7D4II4MQCBOL2NJ7R"
const OTHER = "GB7734Z3XAJUTYYNOIFF32LFLZIOCDL4D53XSVFZGH7NTKHW3VK4RT4A"

function decoded(envelope: string): ContractCall {
  const call = readInvocation(envelope)
  if (!call) throw new Error("The fixture is one contract call")
  return call
}

describe("disputeReason", () => {
  it("names the kind and the order, as the measured builds (FR-013, FR-026)", () => {
    expect(disputeReason("CANCELLATION", "e2e-f06-1")).toBe(
      "CANCELLATION e2e-f06-1"
    )
    expect(disputeReason("CONFIRMATION_TIMEOUT", "e2e-f06-5")).toBe(
      "CONFIRMATION_TIMEOUT e2e-f06-5"
    )
  })
})

describe("isPlatformDisputeInvocation (FR-014)", () => {
  const E1_EXPECTED = {
    contractId: E1,
    platformAddress: PLATFORM,
    reason: disputeReason("CANCELLATION", "e2e-f06-1"),
  }
  const call = () => decoded(E1_DISPUTE)

  it("accepts the real cancellation dispute of E1 and the confirmation dispute of E5", () => {
    expect(isPlatformDisputeInvocation(call(), E1_EXPECTED)).toBe(true)
    expect(
      isPlatformDisputeInvocation(decoded(E5_DISPUTE), {
        contractId: E5,
        platformAddress: PLATFORM,
        reason: disputeReason("CONFIRMATION_TIMEOUT", "e2e-f06-5"),
      })
    ).toBe(true)
  })

  it.each([
    ["another escrow", { contractId: E5 }],
    ["another platform wallet", { platformAddress: OTHER }],
    ["another reason", { reason: "CANCELLATION e2e-f06-2" }],
    ["the other kind", { reason: "CONFIRMATION_TIMEOUT e2e-f06-1" }],
  ])("refuses it when it expects %s", (_, change) => {
    expect(
      isPlatformDisputeInvocation(call(), { ...E1_EXPECTED, ...change })
    ).toBe(false)
  })

  it.each([
    ["no call", () => null],
    [
      "another function",
      () => ({ ...call(), functionName: "resolve_dispute" }),
    ],
    ["another source", () => ({ ...call(), source: OTHER })],
    [
      "another signer argument",
      () => ({ ...call(), args: [OTHER, call().args[1]] }),
    ],
    [
      "a missing argument",
      () => ({ ...call(), args: call().args.slice(0, 1) }),
    ],
    ["an extra argument", () => ({ ...call(), args: [...call().args, "x"] })],
    ["another contract", () => ({ ...call(), contractId: E5 })],
  ])("refuses %s", (_, changed) => {
    expect(isPlatformDisputeInvocation(changed(), E1_EXPECTED)).toBe(false)
  })
})

describe("isResolveToSellerInvocation (FR-014, SC-005)", () => {
  const E1_EXPECTED = {
    contractId: E1,
    resolverAddress: RESOLVER,
    sellerAddress: SELLER,
    amount: amount("1.2440206"),
  }
  const call = () => decoded(E1_RESOLVE)
  const args = () => call().args

  it("accepts the real resolve of E1: the whole balance to the seller, fees to Trustless Work", () => {
    expect(args()[1]).toBe(TRUSTLESS_WORK_FEE_ADDRESS)
    expect(isResolveToSellerInvocation(call(), E1_EXPECTED)).toBe(true)
  })

  it.each([
    ["another amount (the stale balance)", { amount: amount("1.2340206") }],
    ["one stroop more", { amount: amount("1.2440207") }],
    ["another seller", { sellerAddress: OTHER }],
    ["the resolver as seller", { sellerAddress: RESOLVER }],
    ["another escrow", { contractId: E5 }],
    ["another resolver", { resolverAddress: OTHER }],
  ])("refuses it when it expects %s", (_, change) => {
    expect(
      isResolveToSellerInvocation(call(), { ...E1_EXPECTED, ...change })
    ).toBe(false)
  })

  it.each([
    ["no call", () => null],
    [
      "another function",
      () => ({ ...call(), functionName: "withdraw_remaining_funds" }),
    ],
    ["the dispute", () => decoded(E1_DISPUTE)],
    ["another source", () => ({ ...call(), source: OTHER })],
    ["another contract", () => ({ ...call(), contractId: E5 })],
    ["a missing argument", () => ({ ...call(), args: args().slice(0, 2) })],
    [
      "another signer argument",
      () => ({ ...call(), args: [OTHER, args()[1], args()[2]] }),
    ],
    [
      "another fee address",
      () => ({ ...call(), args: [args()[0], OTHER, args()[2]] }),
    ],
    [
      "the fees sent to the seller",
      () => ({ ...call(), args: [args()[0], SELLER, args()[2]] }),
    ],
    [
      "another address paid",
      () => ({
        ...call(),
        args: [args()[0], args()[1], { [OTHER]: BigInt(12440206) }],
      }),
    ],
    [
      "a second entry",
      () => ({
        ...call(),
        args: [
          args()[0],
          args()[1],
          { [SELLER]: BigInt(12440205), [OTHER]: BigInt(1) },
        ],
      }),
    ],
    ["no entry", () => ({ ...call(), args: [args()[0], args()[1], {}] })],
    [
      "a list of entries",
      () => ({ ...call(), args: [args()[0], args()[1], [args()[2]]] }),
    ],
    [
      "an amount that is not a contract integer",
      () => ({
        ...call(),
        args: [args()[0], args()[1], { [SELLER]: 12440206 }],
      }),
    ],
    [
      "a negative amount",
      () => ({
        ...call(),
        args: [args()[0], args()[1], { [SELLER]: BigInt(-12440206) }],
      }),
    ],
  ])("refuses %s", (_, changed) => {
    expect(isResolveToSellerInvocation(changed(), E1_EXPECTED)).toBe(false)
  })
})

describe("nextSettlementStep (plan #77 steps 1–7)", () => {
  const chain = (change: Partial<SettlementChain> = {}): SettlementChain => ({
    balance: amount("1.2340206"),
    isDisputed: false,
    isResolved: false,
    isReleased: false,
    isPartyDisputeBeforeIntent: false,
    ...change,
  })
  const facts = (change: Partial<SettlementFacts> = {}): SettlementFacts => ({
    state: "IN_CUSTODY",
    isHeld: false,
    hasSubmitted: false,
    hasLiveDepositBuild: false,
    hasConfirmedResolve: false,
    chain: chain(),
    ...change,
  })

  it.each<[string, Partial<SettlementFacts>, string]>([
    ["held (OD-B20)", { isHeld: true }, "wait"],
    [
      "a row SUBMITTED: only the network ends it",
      { hasSubmitted: true },
      "wait",
    ],
    [
      "CREATED with a live deposit build (FR-006)",
      { state: "CREATED", hasLiveDepositBuild: true, chain: null },
      "wait_builds",
    ],
    [
      "CREATED with no escrow and every build expired (FR-005)",
      { state: "CREATED", chain: null },
      "cancel_without_return",
    ],
    ["released: a release won", { chain: chain({ isReleased: true }) }, "wait"],
    [
      "a party dispute before the intent (FR-020)",
      { chain: chain({ isDisputed: true, isPartyDisputeBeforeIntent: true }) },
      "party_dispute_wins",
    ],
    [
      "balance below 0.01, not disputed (OD-B26)",
      { state: "CREATED", chain: chain({ balance: amount("0.0099999") }) },
      "cancel_without_return",
    ],
    [
      "balance below 0.01, disputed (OD-B26)",
      {
        state: "CREATED",
        chain: chain({ balance: amount("0.005"), isDisputed: true }),
      },
      "cancel_without_return",
    ],
    [
      "balance exactly 0.01, not disputed",
      { state: "CREATED", chain: chain({ balance: amount("0.01") }) },
      "dispute",
    ],
    ["not disputed (FR-013)", {}, "dispute"],
    [
      "disputed, by us or a party after the intent (FR-016, E2)",
      { chain: chain({ isDisputed: true }) },
      "resolve",
    ],
    [
      "resolve confirmed without its move (FR-018)",
      {
        hasConfirmedResolve: true,
        chain: chain({ balance: amount("0"), isResolved: true }),
      },
      "move",
    ],
    [
      "resolved with no confirmed resolve of ours: someone else resolved",
      { chain: chain({ balance: amount("0"), isResolved: true }) },
      "resolved_elsewhere",
    ],
    [
      "resolved elsewhere, also in CREATED",
      { state: "CREATED", chain: chain({ isResolved: true }) },
      "resolved_elsewhere",
    ],
    [
      "released and resolved: the release is adopted",
      { chain: chain({ isReleased: true, isResolved: true }) },
      "wait",
    ],
    [
      "IN_CUSTODY with balance 0: a verified deposit gone, never a cancel",
      { chain: chain({ balance: amount("0") }) },
      "unexpected_balance",
    ],
    [
      "IN_CUSTODY with balance below 0.01, disputed",
      { chain: chain({ balance: amount("0.0099999"), isDisputed: true }) },
      "unexpected_balance",
    ],
    [
      "IN_CUSTODY with no escrow read (chain null)",
      { chain: null },
      "unexpected_balance",
    ],
  ])("%s → %s", (_, change, step) => {
    expect(nextSettlementStep(facts(change))).toBe(step)
  })

  it("a held order waits even with every other fact ready", () => {
    expect(
      nextSettlementStep(facts({ isHeld: true, hasConfirmedResolve: true }))
    ).toBe("wait")
  })

  it("a live deposit build only waits in CREATED: in custody it is no deposit", () => {
    expect(nextSettlementStep(facts({ hasLiveDepositBuild: true }))).toBe(
      "dispute"
    )
  })
})

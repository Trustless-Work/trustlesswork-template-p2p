import { describe, expect, it } from "vitest"

import { readInvocation } from "@/lib/stellar-transaction"
import type { DecimalAmount } from "@/types"

import { ORDER_STATES } from "./order"

import {
  EXCESS_WATCH_DAYS,
  excessFromRows,
  isExcessReturnInvocation,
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

  describe("a cancelled order (FR-041, OD-B26)", () => {
    const cancelled = { state: "CANCELLED" as const, closedAt: CLOSED }
    it.each([
      ["0.0099999", 0, false],
      ["0.01", 0, true],
      ["0.02", 7 * DAY, true],
      ["0.02", 7 * DAY + 1, false],
    ])("%s at %s ms after the close → %s", (excess, elapsed, expected) => {
      expect(
        shouldReturnExcess(
          amount(excess),
          cancelled,
          new Date(CLOSED.getTime() + elapsed)
        )
      ).toBe(expected)
    })

    it("never without a close time", () => {
      expect(
        shouldReturnExcess(
          amount("1"),
          { state: "CANCELLED", closedAt: null },
          now
        )
      ).toBe(false)
    })
  })

  it.each(
    ORDER_STATES.filter(
      (state) => state !== "COMPLETED" && state !== "CANCELLED"
    )
  )("never from %s", (state) => {
    expect(
      shouldReturnExcess(amount("1"), { state, closedAt: CLOSED }, now)
    ).toBe(false)
  })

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

// The resolver's withdraw of the T008 run on testnet (2026-12-24, `specs/008-custody/research.md` §3,
// tx 3633eba8…2b61): 0.5000061 to the seller. Public chain data, read from Horizon.
const LANDED_WITHDRAW =
  "AAAAAgAAAADTKaswORsNtRH/FKz73rVPHNzauUDVAtRe6miWZCJ8/AAAWecAYeWvAAAAAQAAAAEAAAAAAAAAAAAAAABrLObkAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAAB5LnLCmtQpl/frloKxXOIRTmnrX+Ud61PaKL5qVqIpVcAAAAYd2l0aGRyYXdfcmVtYWluaW5nX2Z1bmRzAAAAAwAAABIAAAAAAAAAANMpqzA5Gw21Ef8UrPvetU8c3Nq5QNUC1F7qaJZkInz8AAAAEgAAAAAAAAAAxr/zbNydbxm8O4CqdAIH4N34kShu0+Ohl87o6G90jMgAAAARAAAAAQAAAAEAAAASAAAAAAAAAADzJS4Bz9lN1cFnDw8q62iwv4zF2bBJcFnVthUfJnq5XgAAAAoAAAAAAAAAAAAAAAAATEt9AAAAAQAAAAAAAAAAAAAAAeS5ywprUKZf365aCsVziEU5p61/lHetT2ii+alaiKVXAAAAGHdpdGhkcmF3X3JlbWFpbmluZ19mdW5kcwAAAAMAAAASAAAAAAAAAADTKaswORsNtRH/FKz73rVPHNzauUDVAtRe6miWZCJ8/AAAABIAAAAAAAAAAMa/82zcnW8ZvDuAqnQCB+Dd+JEobtPjoZfO6OhvdIzIAAAAEQAAAAEAAAABAAAAEgAAAAAAAAAA8yUuAc/ZTdXBZw8PKutosL+MxdmwSXBZ1bYVHyZ6uV4AAAAKAAAAAAAAAAAAAAAAAExLfQAAAAAAAAABAAAAAAAAAAMAAAAGAAAAAVBFzV7Acpp2j9WtAlBYUt9PAo3Ogw5axSIJukhIOy8BAAAAFAAAAAEAAAAGAAAAAeS5ywprUKZf365aCsVziEU5p61/lHetT2ii+alaiKVXAAAAFAAAAAEAAAAHIKzqSHWtH6ObU46SLyVhtd92hcr+hxlY6HaT5tJZucMAAAAGAAAAAQAAAAB/OFuFDJtcoti3WfG/ufJmWd7/M6zaGZ5KYfxfrNO0ZgAAAAFVU0RDAAAAAEI+fQXy7K+/7BkrIVo/G+lq7bjY5wJUq+NBPgIH3layAAAAAQAAAADGv/Ns3J1vGbw7gKp0Agfg3fiRKG7T46GXzujob3SMyAAAAAFVU0RDAAAAAEI+fQXy7K+/7BkrIVo/G+lq7bjY5wJUq+NBPgIH3layAAAAAQAAAADzJS4Bz9lN1cFnDw8q62iwv4zF2bBJcFnVthUfJnq5XgAAAAFVU0RDAAAAAEI+fQXy7K+/7BkrIVo/G+lq7bjY5wJUq+NBPgIH3layAAAABgAAAAFQRc1ewHKado/VrQJQWFLfTwKNzoMOWsUiCbpISDsvAQAAABAAAAABAAAAAgAAAA8AAAAHQmFsYW5jZQAAAAASAAAAAeS5ywprUKZf365aCsVziEU5p61/lHetT2ii+alaiKVXAAAAAQAAAAYAAAAB5LnLCmtQpl/frloKxXOIRTmnrX+Ud61PaKL5qVqIpVcAAAAQAAAAAQAAAAEAAAAPAAAABkVzY3JvdwAAAAAAAQAAAAYAAAAB5LnLCmtQpl/frloKxXOIRTmnrX+Ud61PaKL5qVqIpVcAAAAQAAAAAQAAAAEAAAAPAAAAClJlZW50cmFuY3kAAAAAAAEAG82PAAABXAAACDgAAAAAAABZgwAAAAFkInz8AAAAQO9cttR/lsX0Srz4eAjBMs2uPmsXsx/mEGHydhfwFyVuJnfb5wqwHPaArIk1JUl9goPQ73Y0gTtDmO1BZ2qCrgA="
const REAL = {
  contractId: "CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3",
  resolverAddress: "GDJSTKZQHENQ3NIR74KKZ666WVHRZXG2XFANKAWUL3VGRFTEEJ6PYGPJ",
  sellerAddress: "GDZSKLQBZ7MU3VOBM4HQ6KXLNCYL7DGF3GYES4CZ2W3BKHZGPK4V576H",
  amount: amount("0.5000061"),
}
const OTHER = "GB7734Z3XAJUTYYNOIFF32LFLZIOCDL4D53XSVFZGH7NTKHW3VK4RT4A"

describe("isExcessReturnInvocation (FR-017, FR-018)", () => {
  const call = () => {
    const decoded = readInvocation(LANDED_WITHDRAW)
    if (!decoded) throw new Error("The fixture is one contract call")
    return decoded
  }
  const args = () => call().args

  it("accepts the real withdraw of the expected amount to the seller, by the resolver", () => {
    expect(isExcessReturnInvocation(call(), REAL)).toBe(true)
  })

  it.each([
    ["another amount", { amount: amount("0.5000060") }],
    ["another seller", { sellerAddress: OTHER }],
    [
      "another escrow",
      {
        contractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      },
    ],
    ["another resolver", { resolverAddress: OTHER }],
  ])("refuses it for %s", (_, change) => {
    expect(isExcessReturnInvocation(call(), { ...REAL, ...change })).toBe(false)
  })

  it.each([
    ["no call", () => null],
    [
      "another function",
      () => ({ ...call(), functionName: "resolve_dispute" }),
    ],
    ["another source", () => ({ ...call(), source: OTHER })],
    ["a missing argument", () => ({ ...call(), args: args().slice(0, 2) })],
    [
      "another signer argument",
      () => ({ ...call(), args: [OTHER, args()[1], args()[2]] }),
    ],
    [
      "two distributions",
      () => ({
        ...call(),
        args: [
          args()[0],
          args()[1],
          { [REAL.sellerAddress]: BigInt(5000000), [OTHER]: BigInt(61) },
        ],
      }),
    ],
    [
      "a list of distributions",
      () => ({ ...call(), args: [args()[0], args()[1], [args()[2]]] }),
    ],
    [
      "an amount that is not a contract integer",
      () => ({
        ...call(),
        args: [args()[0], args()[1], { [REAL.sellerAddress]: 5000061 }],
      }),
    ],
  ])("refuses %s", (_, changed) => {
    expect(isExcessReturnInvocation(changed(), REAL)).toBe(false)
  })
})

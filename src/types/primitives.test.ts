import { describe, expect, expectTypeOf, it } from "vitest"

import {
  isDecimalAmount,
  isEntityId,
  isIsoDateTimeString,
  isStellarAccountAddress,
  isStellarContractAddress,
  isTransactionHash,
  type StellarAccountAddress,
  type StellarContractAddress,
} from "@/types"

const ACCOUNT = `G${"A2".repeat(27)}B`
const CONTRACT = `C${"A2".repeat(27)}B`
const HASH = "0a".repeat(32)

describe("branded primitives", () => {
  it.each([
    [isEntityId, "01890a5d-ac96-774b-bcce-b302099a8057"],
    [isIsoDateTimeString, "2026-12-23T10:00:00.000Z"],
    [isStellarAccountAddress, ACCOUNT],
    [isStellarContractAddress, CONTRACT],
    [isTransactionHash, HASH],
    [isDecimalAmount, "0"],
    [isDecimalAmount, "1234567890123.1234567"],
  ])("%o accepts %s", (guard, value) => {
    expect(guard(value)).toBe(true)
  })

  it.each([
    [isEntityId, "7c9e6679-7425-40de-944b-e07fc1f90ae7"],
    [isIsoDateTimeString, "2026-12-23"],
    [isIsoDateTimeString, "2026-02-30T10:00:00.000Z"],
    [isStellarAccountAddress, CONTRACT],
    [isStellarAccountAddress, ACCOUNT.slice(1)],
    [isStellarContractAddress, ACCOUNT],
    [isTransactionHash, HASH.slice(2)],
    [isDecimalAmount, "-1"],
    [isDecimalAmount, "01"],
    [isDecimalAmount, "1."],
    [isDecimalAmount, "1e3"],
    [isDecimalAmount, "0.12345678"],
    [isDecimalAmount, 1],
  ])("%o rejects %s", (guard, value) => {
    expect(guard(value)).toBe(false)
  })

  it("keeps account and contract addresses apart at compile time", () => {
    expectTypeOf<string>().not.toExtend<StellarAccountAddress>()
    expectTypeOf<StellarContractAddress>().not.toExtend<StellarAccountAddress>()
  })
})

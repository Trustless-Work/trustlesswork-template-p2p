declare const brand: unique symbol

type Branded<Name extends string> = string & { readonly [brand]: Name }

export type EntityId = Branded<"EntityId">
export type IsoDateTimeString = Branded<"IsoDateTimeString">
export type StellarAccountAddress = Branded<"StellarAccountAddress">
export type StellarContractAddress = Branded<"StellarContractAddress">
export type TransactionHash = Branded<"TransactionHash">
export type DecimalAmount = Branded<"DecimalAmount">

const UUID_V7 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const ACCOUNT_ADDRESS = /^G[A-Z2-7]{55}$/
const CONTRACT_ADDRESS = /^C[A-Z2-7]{55}$/
const TRANSACTION_HASH = /^[0-9a-f]{64}$/
const DECIMAL_AMOUNT = /^(0|[1-9]\d{0,12})(\.\d{1,7})?$/

export function isEntityId(value: unknown): value is EntityId {
  return typeof value === "string" && UUID_V7.test(value)
}

export function isIsoDateTimeString(
  value: unknown
): value is IsoDateTimeString {
  if (typeof value !== "string" || !ISO_DATE_TIME.test(value)) return false

  const date = new Date(value)
  return !Number.isNaN(date.getTime()) && date.toISOString() === value
}

/** Format only: the checksum is verified where the Stellar SDK is available. */
export function isStellarAccountAddress(
  value: unknown
): value is StellarAccountAddress {
  return typeof value === "string" && ACCOUNT_ADDRESS.test(value)
}

/** Format only: the checksum is verified where the Stellar SDK is available. */
export function isStellarContractAddress(
  value: unknown
): value is StellarContractAddress {
  return typeof value === "string" && CONTRACT_ADDRESS.test(value)
}

export function isTransactionHash(value: unknown): value is TransactionHash {
  return typeof value === "string" && TRANSACTION_HASH.test(value)
}

export function isDecimalAmount(value: unknown): value is DecimalAmount {
  return typeof value === "string" && DECIMAL_AMOUNT.test(value)
}

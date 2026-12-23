import type { WalletReadiness } from "../types/wallet-readiness"

/** Enough for the reserves of the account and the fees of many escrow transactions. */
export const MINIMUM_XLM = 5

export function hasEnoughXlm({ exists, xlm }: WalletReadiness): boolean {
  return exists && Number(xlm) >= MINIMUM_XLM
}

export function isWalletReady(readiness: WalletReadiness): boolean {
  return hasEnoughXlm(readiness) && readiness.hasTrustline
}

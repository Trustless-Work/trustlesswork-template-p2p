import { http, HttpError } from "@/lib/http"

import {
  friendbotResponseSchema,
  horizonAccountSchema,
} from "../schemas/horizon.schema"
import type { EscrowAsset, WalletReadiness } from "../types/wallet-readiness"

const HORIZON_URL = "https://horizon-testnet.stellar.org"
const FRIENDBOT_URL = "https://friendbot.stellar.org"
const NO_ACCOUNT: WalletReadiness = {
  exists: false,
  xlm: "0",
  hasTrustline: false,
  assetBalance: "0",
}

export async function readWallet(
  address: string,
  asset: EscrowAsset,
  signal?: AbortSignal
): Promise<WalletReadiness> {
  let account: unknown
  try {
    account = await http.get(`${HORIZON_URL}/accounts/${address}`, { signal })
  } catch (error) {
    if (error instanceof HttpError && error.kind === "not_found") {
      return NO_ACCOUNT
    }
    throw error
  }

  const { balances } = horizonAccountSchema.parse(account)
  const native = balances.find(({ asset_type }) => asset_type === "native")
  const line = balances.find(
    ({ asset_code, asset_issuer }) =>
      asset_code === asset.code && asset_issuer === asset.issuer
  )

  return {
    exists: true,
    xlm: native?.balance ?? "0",
    hasTrustline: line !== undefined,
    assetBalance: line?.balance ?? "0",
  }
}

/** Asks for testnet XLM. Returns the transaction, or null when the account was already funded. */
export async function fundWithFriendbot(
  address: string
): Promise<string | null> {
  try {
    const response = await http.get(`${FRIENDBOT_URL}/?addr=${address}`)
    return friendbotResponseSchema.parse(response).hash
  } catch (error) {
    if (error instanceof HttpError && error.kind === "validation") return null
    throw error
  }
}

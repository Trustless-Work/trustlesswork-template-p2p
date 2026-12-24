import { Keypair } from "@stellar/stellar-sdk"

import type { StellarAccountAddress } from "../../../types/primitives"
import { serverEnvSchema } from "../server-env-schema"

/** The wallets of an escrow that are not the parties (escrow-integration.md §2). */
export interface PlatformAddresses {
  readonly platform: StellarAccountAddress
  readonly settlementResolver: StellarAccountAddress
  readonly admin: StellarAccountAddress
  readonly arbiter: StellarAccountAddress
}

const addressOf = (secret: string) =>
  Keypair.fromSecret(secret).publicKey() as StellarAccountAddress

export class EscrowEnv {
  get asset(): { code: string; issuer: StellarAccountAddress } {
    return {
      code: serverEnvSchema.ESCROW_ASSET_CODE,
      issuer: serverEnvSchema.ESCROW_ASSET_ISSUER,
    }
  }

  /** What this platform charges on every settlement (OD-B13). */
  get platformFeePercent(): string {
    return serverEnvSchema.PLATFORM_FEE_PERCENT
  }

  /** Undefined when nobody is the arbiter yet. */
  get arbiterAddress(): StellarAccountAddress | undefined {
    return serverEnvSchema.ARBITER_WALLET_ADDRESS
  }

  /** Null without the escrow settings: deposits are off. The schema checked that they go together. */
  get platformAddresses(): PlatformAddresses | null {
    const {
      PLATFORM_WALLET_SECRET_KEY: platform,
      SETTLEMENT_RESOLVER_SECRET_KEY: settlementResolver,
      ESCROW_ADMIN_ADDRESS: admin,
    } = serverEnvSchema
    const arbiter = this.arbiterAddress
    if (!platform || !settlementResolver || !admin || !arbiter) return null

    return {
      platform: addressOf(platform),
      settlementResolver: addressOf(settlementResolver),
      admin,
      arbiter,
    }
  }
}

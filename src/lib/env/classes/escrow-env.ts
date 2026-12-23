import type { StellarAccountAddress } from "../../../types/primitives"
import { serverEnvSchema } from "../server-env-schema"

export class EscrowEnv {
  get asset(): { code: string; issuer: StellarAccountAddress } {
    return {
      code: serverEnvSchema.ESCROW_ASSET_CODE,
      issuer: serverEnvSchema.ESCROW_ASSET_ISSUER,
    }
  }

  /** Undefined when nobody is the arbiter yet. */
  get arbiterAddress(): StellarAccountAddress | undefined {
    return serverEnvSchema.ARBITER_WALLET_ADDRESS
  }
}

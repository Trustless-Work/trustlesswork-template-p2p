import { clientEnvSchema } from "../client-env-schema"

export class StellarEnv {
  get network(): "testnet" {
    return clientEnvSchema.NEXT_PUBLIC_STELLAR_NETWORK
  }
}

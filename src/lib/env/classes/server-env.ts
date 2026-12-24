import { DatabaseEnv } from "./database-env"
import { EncryptionEnv } from "./encryption-env"
import { EscrowEnv } from "./escrow-env"
import { RuntimeEnv } from "./runtime-env"
import { StorageEnv } from "./storage-env"
import { TrustlessWorkEnv } from "./trustless-work-env"

export class ServerEnv {
  readonly database = new DatabaseEnv()
  readonly encryption = new EncryptionEnv()
  readonly escrow = new EscrowEnv()
  readonly runtime = new RuntimeEnv()
  readonly storage = new StorageEnv()
  readonly trustlessWork = new TrustlessWorkEnv()
}

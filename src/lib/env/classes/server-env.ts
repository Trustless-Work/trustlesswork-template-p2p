import { DatabaseEnv } from "./database-env"
import { EncryptionEnv } from "./encryption-env"
import { RuntimeEnv } from "./runtime-env"

export class ServerEnv {
  readonly database = new DatabaseEnv()
  readonly encryption = new EncryptionEnv()
  readonly runtime = new RuntimeEnv()
}

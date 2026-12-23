import { AppEnv } from "./app-env"
import { StellarEnv } from "./stellar-env"

export class ClientEnv {
  readonly app = new AppEnv()
  readonly stellar = new StellarEnv()
}

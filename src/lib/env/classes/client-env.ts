import { AppEnv } from "./app-env"
import { CavosEnv } from "./cavos-env"
import { StellarEnv } from "./stellar-env"

export class ClientEnv {
  readonly app = new AppEnv()
  readonly cavos = new CavosEnv()
  readonly stellar = new StellarEnv()
}

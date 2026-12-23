import { defineConfig, mergeConfig } from "vitest/config"

import unitConfig from "./vitest.config"

/** Needs network, so it is not part of `pnpm test`. */
export default mergeConfig(
  { ...unitConfig, test: { env: unitConfig.test?.env } },
  defineConfig({ test: { include: ["src/**/*.external.test.ts"] } })
)

import { defineConfig, mergeConfig } from "vitest/config"

import {
  cliDatabaseUrl,
  toTestDatabaseUrl,
} from "./src/lib/env/tooling-env-schema"
import unitConfig from "./vitest.config"

if (cliDatabaseUrl === "") {
  throw new Error("DATABASE_URL is missing: copy .env.example to .env")
}

export default mergeConfig(
  { ...unitConfig, test: { env: unitConfig.test?.env } },
  defineConfig({
    test: {
      include: ["src/**/*.db.test.ts"],
      env: { DATABASE_URL: toTestDatabaseUrl(cliDatabaseUrl) },
      globalSetup: "src/lib/db/testing/global-setup.ts",
      // One database for all the files.
      fileParallelism: false,
    },
  })
)

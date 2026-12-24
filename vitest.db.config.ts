import { defineConfig, mergeConfig } from "vitest/config"

import {
  cliDatabaseUrl,
  cliStorageEndpoint,
  TEST_BUCKET,
  toTestDatabaseUrl,
  toTestStorageEndpoint,
} from "./src/lib/env/tooling-env-schema"
import unitConfig from "./vitest.config"

for (const [name, value] of [
  ["DATABASE_URL", cliDatabaseUrl],
  ["S3_ENDPOINT", cliStorageEndpoint],
]) {
  if (value === "") {
    throw new Error(`${name} is missing: copy .env.example to .env`)
  }
}

export default mergeConfig(
  { ...unitConfig, test: { env: unitConfig.test?.env } },
  defineConfig({
    test: {
      include: ["src/**/*.db.test.ts"],
      env: {
        DATABASE_URL: toTestDatabaseUrl(cliDatabaseUrl),
        S3_ENDPOINT: toTestStorageEndpoint(cliStorageEndpoint),
        S3_BUCKET: TEST_BUCKET,
      },
      globalSetup: "src/lib/db/testing/global-setup.ts",
      // One database for all the files.
      fileParallelism: false,
    },
  })
)

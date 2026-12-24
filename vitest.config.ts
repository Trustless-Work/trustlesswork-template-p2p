import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Next.js handles "server-only" itself; outside it the package always throws.
      "server-only": fileURLToPath(
        new URL("./node_modules/server-only/empty.js", import.meta.url)
      ),
    },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts", "*.test.ts"],
    exclude: ["**/node_modules/**", "**/*.db.test.ts", "**/*.external.test.ts"],
    env: {
      // Never reached: tests that need a database are *.db.test.ts.
      DATABASE_URL: "postgresql://unit:unit@localhost:1/unit",
      DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_STELLAR_NETWORK: "testnet",
      NEXT_PUBLIC_CAVOS_APP_ID: "unit-test-app",
      NEXT_PUBLIC_CAVOS_APP_SALT: "unit-test-salt",
      NEXT_PUBLIC_CAVOS_ENVIRONMENT: "development",
      ESCROW_ASSET_CODE: "USDC",
      PLATFORM_FEE_PERCENT: "1",
      ESCROW_ASSET_ISSUER:
        "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      // Never reached: tests that need storage are *.db.test.ts.
      S3_ENDPOINT: "http://localhost:1",
      S3_REGION: "us-east-1",
      S3_BUCKET: "unit-test",
      S3_ACCESS_KEY_ID: "unit",
      S3_SECRET_ACCESS_KEY: "unit",
    },
  },
})

// For the Prisma CLI and the database tests, which run outside Next.js.
import { existsSync } from "node:fs"

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "db"]
const TEST_DATABASE = "p2p_test"

// Next.js loads .env by itself; these tools do not. Values already set win.
if (existsSync(".env")) process.loadEnvFile(".env")

/** Empty when missing: `prisma generate` runs on install, before any .env exists. */
export const cliDatabaseUrl = process.env.DATABASE_URL ?? ""

/** Same server as DATABASE_URL, another database. The tests delete it on every run. */
export function toTestDatabaseUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl)

  if (!LOCAL_HOSTS.includes(url.hostname)) {
    throw new Error("Database tests only run against a local DATABASE_URL")
  }

  url.pathname = `/${TEST_DATABASE}`
  return url.toString()
}

/** Environment for a child process that must use another database. */
export function envWithDatabase(databaseUrl: string): NodeJS.ProcessEnv {
  return { ...process.env, DATABASE_URL: databaseUrl }
}

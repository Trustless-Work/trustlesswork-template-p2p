import { execFileSync } from "node:child_process"

import { envWithDatabase } from "../../env/tooling-env-schema"

/** Runs the Prisma CLI on the given database. Throws, with its output, if it fails. */
export function runPrisma(databaseUrl: string, args: readonly string[]): void {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", ...args],
    { env: envWithDatabase(databaseUrl), stdio: "pipe" }
  )
}

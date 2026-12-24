// pnpm orders:lift-hold <orderId> --reason <text> [--apply]: an operator lifts an integrity hold
// after checking the chain (OD-B20, docs/guides/operations.md §Integrity alerts).
// Without --apply it only shows the database, the order and its hold, and changes nothing.
// Runs with plain `node` through scripts/src-loader.mjs, which resolves the app's `@/` imports.
import { randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

import type { HoldView, LiftResult } from "@/server/hold"

const ORDER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const USAGE = "Usage: pnpm orders:lift-hold <orderId> --reason <text> [--apply]"

export interface LiftOperations {
  /** Where the command acts: host and database name, never a user or a password. */
  readonly database: string
  readHold(orderId: string): Promise<HoldView | null>
  liftHold(
    orderId: string,
    options: { reason: string; requestId: string }
  ): Promise<LiftResult>
  /** Null when the reason can be stored. */
  reasonProblem(reason: string): string | null
}

/** `host:port/database` of a connection string, without its credentials. */
export function databaseOf(url: string): string {
  const { host, pathname } = new URL(url)
  return `${host}${pathname}`
}

function describe(view: HoldView): string[] {
  const lines = [
    `Order:    ${view.orderId}`,
    `State:    ${view.state} (this command never changes it)`,
    view.holdAt
      ? `Hold:     ${view.holdCode ?? "?"} since ${view.holdAt.toISOString()}`
      : "Hold:     none",
  ]
  for (const alert of view.alerts) {
    lines.push(
      `Alert:    ${alert.createdAt.toISOString()} ${alert.code ?? "?"} tx ${alert.txHash ?? "-"}`
    )
  }
  return lines
}

/** Returns false when it refuses or fails. Prints no secret: no connection string, no key. */
export async function runLiftHold(
  argv: readonly string[],
  operations: LiftOperations,
  print: (line: string) => void
): Promise<boolean> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        reason: { type: "string" },
        apply: { type: "boolean", default: false },
      },
    })
  } catch {
    print(USAGE)
    return false
  }
  const [orderId, ...extra] = parsed.positionals
  const reason = parsed.values.reason ?? ""
  if (!orderId || extra.length > 0 || !ORDER_ID.test(orderId)) {
    print(`Refused: give one order id. ${USAGE}`)
    return false
  }
  const problem = operations.reasonProblem(reason)
  if (problem) {
    print(`Refused: --reason is required (${problem}). ${USAGE}`)
    return false
  }

  print(`Database: ${operations.database}`)
  const view = await operations.readHold(orderId)
  if (!view) {
    print("Refused: no such order in this database. Is it the right one?")
    return false
  }
  describe(view).forEach((line) => print(line))
  if (!view.holdAt) {
    print("Nothing to lift: nothing changed.")
    return true
  }
  if (!parsed.values.apply) {
    print(
      "Dry run: nothing changed. Check the database above, then add --apply."
    )
    return true
  }

  const result = await operations.liftHold(orderId, {
    reason,
    requestId: randomUUID(),
  })
  print(
    result.lifted
      ? `Hold lifted, audited as HOLD_LIFTED. State still ${view.state}: the normal rules and time limits apply again.`
      : "Nothing to lift: someone lifted it meanwhile. Nothing changed."
  )
  return true
}

async function main(): Promise<void> {
  const { serverEnv } = await import("@/lib/env/server")
  const { db } = await import("@/lib/db")
  const hold = await import("@/server/hold")
  try {
    const done = await runLiftHold(
      process.argv.slice(2),
      {
        database: databaseOf(serverEnv.database.url),
        readHold: hold.readHold,
        liftHold: hold.liftHold,
        reasonProblem: (reason) => {
          const checked = hold.liftReasonOf(reason)
          return "problem" in checked ? checked.problem : null
        },
      },
      (line) => process.stdout.write(`${line}\n`)
    )
    if (!done) process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    // The name only: a message can repeat the connection string or the data of the call.
    const name = error instanceof Error ? error.name : "unknown error"
    process.stderr.write(`Failed: ${name}\n`)
    process.exitCode = 1
  })
}

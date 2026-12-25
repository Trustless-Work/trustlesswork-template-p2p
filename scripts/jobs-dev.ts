// pnpm jobs:dev [--once] [--interval <seconds>] [--url <local url>]
// The local scheduler: calls GET /api/cron/tick of the running app every 30 s, with CRON_SECRET
// from .env, as the host's cron does in a deployment (docs/guides/setup.md §5). It posts to a
// local URL only and prints the counts of each run: never the secret.
// Runs with plain `node` through scripts/src-loader.mjs, which resolves the app's `@/` imports.
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

import { isLocalUrl } from "./webhooks-test"

export const DEFAULT_URL = "http://localhost:3000/api/cron/tick"
const DEFAULT_INTERVAL_S = 30
const COUNTS = [
  "transactions",
  "events",
  "orders",
  "challengesDeleted",
  "twCalls",
  "rateLimited",
  "stoppedEarly",
  "ms",
] as const
const USAGE =
  "Usage: pnpm jobs:dev [--once] [--interval 30] [--url http://localhost:3000/api/cron/tick]"

export interface TickAnswer {
  readonly status: number
  readonly body: unknown
}

export interface JobsDevDeps {
  /** `CRON_SECRET`. */
  readonly secret: string | undefined
  /** Calls the tick and answers its status and JSON body (null when there is none). */
  call(url: string, secret: string): Promise<TickAnswer>
  /** Waits between runs; resolves false to stop. */
  wait(seconds: number): Promise<boolean>
}

/** One line of counts, from known keys only: whatever else the answer holds is not printed. */
export function countsOf(body: unknown): string {
  const record =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {}
  return COUNTS.filter((key) =>
    ["number", "boolean"].includes(typeof record[key])
  )
    .map((key) => `${key}=${String(record[key])}`)
    .join(" ")
}

/** Returns false when it refuses, or when a run is not answered 200. */
export async function runJobsDev(
  argv: readonly string[],
  deps: JobsDevDeps,
  print: (line: string) => void
): Promise<boolean> {
  let values
  try {
    ;({ values } = parseArgs({
      args: [...argv],
      options: {
        once: { type: "boolean", default: false },
        interval: { type: "string", default: String(DEFAULT_INTERVAL_S) },
        url: { type: "string", default: DEFAULT_URL },
      },
    }))
  } catch {
    print(USAGE)
    return false
  }
  if (!isLocalUrl(values.url)) {
    print("Refused: only a URL on this machine (localhost, 127.0.0.1, [::1]).")
    return false
  }
  const interval = Number(values.interval)
  if (!Number.isInteger(interval) || interval < 1 || interval > 3600) {
    print("Refused: --interval takes whole seconds from 1 to 3600.")
    return false
  }
  if (!deps.secret) {
    print(
      "Refused: set CRON_SECRET in .env (openssl rand -hex 32), the same the app uses."
    )
    return false
  }

  let isOk = true
  do {
    const time = new Date().toISOString().slice(11, 19)
    let answer: TickAnswer
    try {
      answer = await deps.call(values.url, deps.secret)
    } catch (error) {
      // The name only: a message could repeat a header. The next run tries again.
      isOk = false
      print(
        `${time} Failed: ${error instanceof Error ? error.name : "unknown error"}. Is the app running?`
      )
      continue
    }
    const { status, body } = answer
    if (status === 200) {
      print(`${time} ${countsOf(body)}`)
    } else {
      isOk = false
      print(
        `${time} ${status}${status === 401 ? " (CRON_SECRET differs from the app's?)" : ""}`
      )
    }
  } while (!values.once && (await deps.wait(interval)))
  return isOk
}

async function call(url: string, secret: string): Promise<TickAnswer> {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${secret}` },
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  })
  const isJson = response.headers.get("content-type")?.includes("json")
  return {
    status: response.status,
    body: isJson ? ((await response.json()) as unknown) : null,
  }
}

async function main(): Promise<void> {
  const { serverEnv } = await import("@/lib/env/server")
  const done = await runJobsDev(
    process.argv.slice(2),
    {
      secret: serverEnv.cron.secret,
      call,
      wait: async (seconds) => {
        await sleep(seconds * 1000)
        return true
      },
    },
    (line) => process.stdout.write(`${line}\n`)
  )
  if (!done) process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    // The name only: a message could repeat a header.
    const name = error instanceof Error ? error.name : "unknown error"
    process.stderr.write(`Failed: ${name}. Is the app running?\n`)
    process.exitCode = 1
  })
}

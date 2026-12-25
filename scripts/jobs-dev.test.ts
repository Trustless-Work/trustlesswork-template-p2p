import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"

import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  DEFAULT_URL,
  type JobsDevDeps,
  runJobsDev,
  type TickAnswer,
} from "./jobs-dev"

const SECRET = randomBytes(32).toString("hex")
const SUMMARY = {
  transactions: 1,
  events: 0,
  orders: 2,
  challengesDeleted: 3,
  stoppedEarly: false,
  rateLimited: false,
  twCalls: 6,
  ms: 40,
}

let lines: string[]
let calls: { url: string; secret: string }[]
let answers: (TickAnswer | Error)[]
let waits: number[]
let deps: JobsDevDeps

const run = (...argv: string[]) =>
  runJobsDev(argv, deps, (line) => lines.push(line))

beforeEach(() => {
  lines = []
  calls = []
  waits = []
  answers = [{ status: 200, body: SUMMARY }]
  deps = {
    secret: SECRET,
    call: vi.fn(async (url: string, secret: string) => {
      calls.push({ url, secret })
      const answer = answers[calls.length - 1] ?? { status: 200, body: SUMMARY }
      if (answer instanceof Error) throw answer
      return answer
    }),
    // Three runs, then stop.
    wait: vi.fn(async (seconds: number) => {
      waits.push(seconds)
      return waits.length < 3
    }),
  }
})

describe("jobs:dev", () => {
  it("--once calls the local tick with the secret and prints the counts", async () => {
    expect(await run("--once")).toBe(true)

    expect(calls).toEqual([{ url: DEFAULT_URL, secret: SECRET }])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(
      /^\d\d:\d\d:\d\d transactions=1 events=0 orders=2 challengesDeleted=3 twCalls=6 rateLimited=false stoppedEarly=false ms=40$/
    )
  })

  it("runs every 30 s by default, and every --interval seconds", async () => {
    await run()
    expect(calls).toHaveLength(3)
    expect(waits).toEqual([30, 30, 30])

    waits = []
    calls = []
    await run("--interval", "5")
    expect(waits).toEqual([5, 5, 5])
  })

  it("keeps going after a failed run and says so", async () => {
    answers = [
      new TypeError("fetch failed"),
      { status: 401, body: null },
      { status: 200, body: SUMMARY },
    ]

    expect(await run()).toBe(false)
    expect(calls).toHaveLength(3)
    expect(lines[0]).toContain("Failed: TypeError. Is the app running?")
    expect(lines[1]).toContain("401")
    expect(lines[2]).toContain("orders=2")
  })

  it("prints known counts only, never the secret or anything else the answer holds", async () => {
    answers = [
      {
        status: 200,
        body: { ...SUMMARY, note: `leak ${SECRET}`, orders: "x" },
      },
    ]
    await run("--once")

    const output = lines.join("\n")
    expect(output).not.toContain(SECRET)
    expect(output).not.toContain("leak")
    expect(output).not.toContain("orders=")
  })

  it("refuses a URL that is not on this machine, and calls nothing", async () => {
    for (const url of [
      "https://example.com/api/cron/tick",
      "http://10.0.0.2:3000/api/cron/tick",
      "ftp://localhost/x",
    ]) {
      expect(await run("--once", "--url", url)).toBe(false)
    }
    expect(calls).toEqual([])
  })

  it("refuses without CRON_SECRET, and bad arguments", async () => {
    expect(await run("--interval", "0")).toBe(false)
    expect(await run("--interval", "1.5")).toBe(false)
    expect(await run("--unknown")).toBe(false)
    deps = { ...deps, secret: undefined }
    expect(await run("--once")).toBe(false)
    expect(lines.at(-1)).toContain("CRON_SECRET")
    expect(calls).toEqual([])
  })
})

describe("plain node", () => {
  it("loads the command with scripts/src-loader.mjs", () => {
    const out = execFileSync(
      process.execPath,
      [
        "--import",
        "./scripts/src-loader.mjs",
        "--input-type=module",
        "-e",
        'const m = await import("./scripts/jobs-dev.ts"); console.log(typeof m.runJobsDev)',
      ],
      { encoding: "utf8" }
    )
    expect(out.trim()).toBe("function")
  })
})

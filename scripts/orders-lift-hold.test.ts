import { execFileSync } from "node:child_process"

import { beforeEach, describe, expect, it, vi } from "vitest"

import type { HoldView, LiftResult } from "@/server/hold"

import {
  databaseOf,
  type LiftOperations,
  runLiftHold,
} from "./orders-lift-hold"

const ORDER = "019b5f3e-7c1a-7000-8000-0000000000aa"
const HELD: HoldView = {
  orderId: ORDER,
  state: "IN_CUSTODY",
  holdAt: new Date("2026-12-24T10:00:00.000Z"),
  holdCode: "OUTSIDE_ACTION_NOT_ALLOWED",
  alerts: [
    {
      createdAt: new Date("2026-12-24T10:00:00.000Z"),
      code: "OUTSIDE_ACTION_NOT_ALLOWED",
      txHash: "ab".repeat(32),
    },
  ],
}

let lines: string[]
let operations: LiftOperations & {
  readHold: ReturnType<typeof vi.fn<LiftOperations["readHold"]>>
  liftHold: ReturnType<typeof vi.fn<LiftOperations["liftHold"]>>
}

const run = (...argv: string[]) =>
  runLiftHold(argv, operations, (line) => lines.push(line))

beforeEach(() => {
  lines = []
  operations = {
    database: "localhost:5432/p2p",
    readHold: vi.fn<LiftOperations["readHold"]>().mockResolvedValue(HELD),
    liftHold: vi
      .fn<LiftOperations["liftHold"]>()
      .mockResolvedValue({ lifted: true, holdCode: HELD.holdCode }),
    reasonProblem: (reason) =>
      reason.trim() === "" ? "Use 1 to 500 characters" : null,
  }
})

describe("orders:lift-hold", () => {
  it("without --apply shows the database, the order and its hold, and changes nothing", async () => {
    expect(await run(ORDER, "--reason", "chain checked")).toBe(true)

    expect(operations.liftHold).not.toHaveBeenCalled()
    expect(lines[0]).toBe("Database: localhost:5432/p2p")
    expect(lines.join("\n")).toContain("State:    IN_CUSTODY")
    expect(lines.join("\n")).toContain(
      "Hold:     OUTSIDE_ACTION_NOT_ALLOWED since 2026-12-24T10:00:00.000Z"
    )
    expect(lines.join("\n")).toContain(`tx ${"ab".repeat(32)}`)
    expect(lines.at(-1)).toContain("Dry run: nothing changed")
  })

  it("with --apply lifts it with the reason, and says the state did not change", async () => {
    expect(await run(ORDER, "--reason", "chain checked", "--apply")).toBe(true)

    expect(operations.liftHold).toHaveBeenCalledWith(ORDER, {
      reason: "chain checked",
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })
    expect(lines.at(-1)).toContain("Hold lifted")
    expect(lines.at(-1)).toContain("State still IN_CUSTODY")
  })

  it("an order without a hold, or lifted meanwhile: nothing changes", async () => {
    operations.readHold.mockResolvedValue({
      ...HELD,
      holdAt: null,
      holdCode: null,
    })
    expect(await run(ORDER, "--reason", "x", "--apply")).toBe(true)
    expect(operations.liftHold).not.toHaveBeenCalled()
    expect(lines.at(-1)).toBe("Nothing to lift: nothing changed.")

    operations.readHold.mockResolvedValue(HELD)
    operations.liftHold.mockResolvedValue({ lifted: false } as LiftResult)
    await run(ORDER, "--reason", "x", "--apply")
    expect(lines.at(-1)).toContain("lifted it meanwhile")
  })

  it("refuses without a reason, an order id, or an order in this database", async () => {
    expect(await run(ORDER)).toBe(false)
    expect(await run(ORDER, "--reason", "  ")).toBe(false)
    expect(await run("--reason", "x")).toBe(false)
    expect(await run("not-an-id", "--reason", "x")).toBe(false)
    expect(await run(ORDER, ORDER, "--reason", "x")).toBe(false)
    expect(await run(ORDER, "--reason", "x", "--force")).toBe(false)
    expect(operations.readHold).not.toHaveBeenCalled()

    operations.readHold.mockResolvedValue(null)
    expect(await run(ORDER, "--reason", "x", "--apply")).toBe(false)
    expect(lines.at(-1)).toContain("no such order in this database")
    expect(operations.liftHold).not.toHaveBeenCalled()
  })

  it("names the database without its credentials", () => {
    expect(databaseOf("postgresql://p2p:s3cret@db.internal:5432/p2p")).toBe(
      "db.internal:5432/p2p"
    )
  })
})

describe("scripts/src-loader.mjs", () => {
  it("lets plain node load the command's server code", () => {
    // Fails when a file on the command's import path stops being plain-node TypeScript.
    const out = execFileSync(
      process.execPath,
      [
        "--import",
        "./scripts/src-loader.mjs",
        "--input-type=module",
        "-e",
        'const m = await import("@/server/hold"); console.log(typeof m.liftHold)',
      ],
      { encoding: "utf8" }
    )
    expect(out.trim()).toBe("function")
  })
})

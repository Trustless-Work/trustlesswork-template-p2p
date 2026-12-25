import { randomBytes } from "node:crypto"

import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const runTick = vi.fn()
vi.mock("@/server/scheduler", () => ({ runTick }))

const SECRET = randomBytes(32).toString("hex")
const URL = "http://localhost:3000/api/cron/tick"
const SUMMARY = {
  transactions: 1,
  events: 0,
  orders: 2,
  challengesDeleted: 0,
  stoppedEarly: false,
  rateLimited: false,
  twCalls: 6,
  ms: 12,
}

type Get = (request: NextRequest, context: unknown) => Promise<Response>
let GET: Get
let logged: string[]

function tick(authorization?: string) {
  const headers: Record<string, string> = {}
  if (authorization !== undefined) headers.authorization = authorization
  return GET(new NextRequest(URL, { headers }), {
    params: Promise.resolve({}),
  })
}

beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv("CRON_SECRET", SECRET)
  runTick.mockReset().mockResolvedValue(SUMMARY)
  logged = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: string) => {
      logged.push(line)
    })
  }
  ;({ GET } = (await import("./route")) as { GET: Get })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("GET /api/cron/tick", () => {
  it("runs one tick with the right secret and answers its counts", async () => {
    const response = await tick(`Bearer ${SECRET}`)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(SUMMARY)
    expect(runTick).toHaveBeenCalledOnce()
    expect(runTick.mock.calls[0]?.[0]).toEqual({
      requestId: expect.any(String),
    })
  })

  it.each([
    ["no header", undefined],
    ["a wrong secret", `Bearer ${randomBytes(32).toString("hex")}`],
    ["the secret with one more character", `Bearer ${SECRET}x`],
    ["the secret without the scheme", SECRET],
    ["another scheme", `Basic ${SECRET}`],
    ["an empty token", "Bearer "],
  ])("answers 401 with no body and runs nothing: %s", async (_, header) => {
    const response = await tick(header)

    expect(response.status).toBe(401)
    expect(await response.text()).toBe("")
    expect(runTick).not.toHaveBeenCalled()
  })

  it("refuses every call while CRON_SECRET is not set, even an empty bearer", async () => {
    vi.resetModules()
    vi.stubEnv("CRON_SECRET", "")
    ;({ GET } = (await import("./route")) as { GET: Get })

    for (const header of ["Bearer ", "Bearer undefined", `Bearer ${SECRET}`]) {
      expect((await tick(header)).status).toBe(401)
    }
    expect(runTick).not.toHaveBeenCalled()
  })

  it("never logs the secret, right or wrong", async () => {
    const wrong = randomBytes(32).toString("hex")
    await tick(`Bearer ${SECRET}`)
    await tick(`Bearer ${wrong}`)

    const output = logged.join("\n")
    expect(output).toContain("cron.refused")
    expect(output).not.toContain(SECRET)
    expect(output).not.toContain(wrong)
  })
})

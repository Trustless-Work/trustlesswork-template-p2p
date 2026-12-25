import { describe, expect, it, vi } from "vitest"

import type { StellarContractAddress } from "@/types"

import { newCallMeter, withCallMeter } from "./call-meter"
import { createTrustlessWorkAdapter } from "./client"

const CONTRACT =
  "CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3" as StellarContractAddress

const answer = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ data: [], hasMore: false, nextCursor: null }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })

function adapterAnswering(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>()
  for (const response of responses) fetch.mockResolvedValueOnce(response)
  const adapter = createTrustlessWorkAdapter({
    baseURL: "https://tw.test",
    apiKey: "id.secret",
    fetch,
  })
  return { adapter, fetch }
}

describe("call meter", () => {
  it("counts every request of a run, answered or refused", async () => {
    const { adapter } = adapterAnswering(answer(200), answer(503), answer(200))
    const meter = newCallMeter()

    await withCallMeter(meter, async () => {
      await adapter.readEscrowEvents(CONTRACT)
      // A caller that swallows the error still spent the call.
      await adapter.readEscrowEvents(CONTRACT).catch(() => undefined)
      await adapter.readEscrowDeposits(CONTRACT)
    })

    expect(meter).toEqual({
      calls: 3,
      rateLimited: false,
      retryAfterSeconds: null,
    })
  })

  it("sees the first 429 and its Retry-After even when the error is swallowed", async () => {
    const { adapter } = adapterAnswering(
      answer(429, { "retry-after": "120" }),
      answer(429, { "retry-after": "5" })
    )
    const meter = newCallMeter()

    await withCallMeter(meter, async () => {
      await adapter.readEscrowEvents(CONTRACT).catch(() => undefined)
      await adapter.readEscrowEvents(CONTRACT).catch(() => undefined)
    })

    expect(meter).toEqual({
      calls: 2,
      rateLimited: true,
      retryAfterSeconds: 120,
    })
  })

  it("a 429 with no Retry-After leaves the default to the caller", async () => {
    const { adapter } = adapterAnswering(answer(429))
    const meter = newCallMeter()

    await withCallMeter(meter, () =>
      adapter.readEscrowEvents(CONTRACT).catch(() => undefined)
    )

    expect(meter).toMatchObject({ rateLimited: true, retryAfterSeconds: null })
  })

  it("does not count outside a run, nor a call refused before any request", async () => {
    const { adapter } = adapterAnswering(answer(200))
    await adapter.readEscrowEvents(CONTRACT)

    const meter = newCallMeter()
    const unconfigured = createTrustlessWorkAdapter({
      baseURL: "https://tw.test",
      apiKey: undefined,
      fetch: vi.fn(),
    })
    await withCallMeter(meter, () =>
      unconfigured.readEscrowEvents(CONTRACT).catch(() => undefined)
    )

    expect(meter.calls).toBe(0)
  })

  it("keeps two runs at once apart", async () => {
    const first = adapterAnswering(answer(200), answer(200))
    const second = adapterAnswering(answer(200))
    const a = newCallMeter()
    const b = newCallMeter()

    await Promise.all([
      withCallMeter(a, async () => {
        await first.adapter.readEscrowEvents(CONTRACT)
        await first.adapter.readEscrowEvents(CONTRACT)
      }),
      withCallMeter(b, () => second.adapter.readEscrowEvents(CONTRACT)),
    ])

    expect([a.calls, b.calls]).toEqual([2, 1])
  })
})

import { onlineManager } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { HttpError, type HttpErrorKind } from "./http"
import { createQueryClient } from "./query-client"

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  onlineManager.setOnline(true)
})

async function countAttempts(error: Error): Promise<number> {
  const queryFn = vi.fn().mockRejectedValue(error)
  const result = createQueryClient()
    .fetchQuery({ queryKey: ["x"], queryFn })
    .catch(() => null)

  await vi.runAllTimersAsync()
  await result
  return queryFn.mock.calls.length
}

function httpError(kind: HttpErrorKind): HttpError {
  return new HttpError(kind, { kind, status: null })
}

describe("createQueryClient", () => {
  it.each(["network", "server"] as const)("retries %s twice", async (kind) => {
    expect(await countAttempts(httpError(kind))).toBe(3)
  })

  it.each(["unauthorized", "validation", "invalid_response"] as const)(
    "does not retry %s",
    async (kind) => {
      expect(await countAttempts(httpError(kind))).toBe(1)
    }
  )

  it("does not retry a response that fails validation", async () => {
    expect(await countAttempts(new Error("ZodError"))).toBe(1)
  })

  it("fails an action without connection, instead of sending it later", async () => {
    onlineManager.setOnline(false)
    const mutationFn = vi.fn().mockRejectedValue(httpError("network"))
    const client = createQueryClient()
    const mutation = client.getMutationCache().build(client, { mutationFn })

    mutation.execute(undefined).catch(() => null)
    await vi.runAllTimersAsync()

    expect(mutation.state).toMatchObject({ status: "error", isPaused: false })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z, ZodError } from "zod"

import { http, HttpError, onUnauthorized } from "./http"

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function reply(status: number, body?: unknown): void {
  fetchMock.mockResolvedValueOnce(
    new Response(body === undefined ? null : JSON.stringify(body), { status })
  )
}

async function rejection(promise: Promise<unknown>): Promise<HttpError> {
  const error: unknown = await promise.then(
    () => null,
    (reason: unknown) => reason
  )
  if (!(error instanceof HttpError)) throw new Error("Expected an HttpError")
  return error
}

describe("http", () => {
  it("sends the body as JSON", async () => {
    reply(201, { id: "1" })

    await expect(http.post("/api/offers", { price: "10" })).resolves.toEqual({
      id: "1",
    })
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/offers",
      expect.objectContaining({
        method: "POST",
        body: '{"price":"10"}',
        headers: expect.objectContaining({
          "Content-Type": "application/json",
        }),
      })
    )
  })

  it("resolves an empty response to null", async () => {
    reply(204)

    await expect(http.delete("/api/offers/1")).resolves.toBeNull()
  })

  it.each([
    [400, "validation"],
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "conflict"],
    [418, "client"],
    [422, "validation"],
    [429, "rate_limited"],
    [503, "server"],
  ])("maps %i to %s", async (status, kind) => {
    reply(status)

    expect(await rejection(http.get("/api/x"))).toMatchObject({ kind, status })
  })

  it("keeps the code, message and request id of the server", async () => {
    reply(409, {
      code: "OFFER_WITHDRAWN",
      message: "The offer was withdrawn",
      requestId: "req-1",
    })

    expect(await rejection(http.get("/api/x"))).toMatchObject({
      code: "OFFER_WITHDRAWN",
      message: "The offer was withdrawn",
      requestId: "req-1",
    })
  })

  it("keeps the seconds to wait of a 429", async () => {
    reply(429, {
      code: "CHAT_RATE_LIMITED",
      message: "Wait",
      retryAfterSeconds: 12,
    })

    expect(await rejection(http.post("/api/x", {}))).toMatchObject({
      kind: "rate_limited",
      retryAfterSeconds: 12,
    })
  })

  it("reports a success response that is not JSON", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>"))

    expect((await rejection(http.get("/api/x"))).kind).toBe("invalid_response")
  })

  it("reports a network failure", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"))

    expect(await rejection(http.get("/api/x"))).toMatchObject({
      kind: "network",
      status: null,
    })
  })

  it("rethrows an abort unchanged", async () => {
    const abort = new DOMException("Aborted", "AbortError")
    fetchMock.mockRejectedValueOnce(abort)

    await expect(
      http.get("/api/x", { signal: AbortSignal.abort() })
    ).rejects.toBe(abort)
  })
})

describe("onUnauthorized", () => {
  it("runs on 401 only, until it is removed", async () => {
    const handler = vi.fn()
    const remove = onUnauthorized(handler)

    reply(403)
    await rejection(http.get("/api/x"))
    expect(handler).not.toHaveBeenCalled()

    reply(401)
    const error = await rejection(http.get("/api/x"))
    expect(handler).toHaveBeenCalledExactlyOnceWith(error)

    remove()
    reply(401)
    await rejection(http.get("/api/x"))
    expect(handler).toHaveBeenCalledOnce()
  })
})

describe("a service that parses with Zod", () => {
  const offerSchema = z.object({ id: z.string(), price: z.string() })

  async function getOffer(id: string): Promise<z.infer<typeof offerSchema>> {
    return offerSchema.parse(await http.get(`/api/offers/${id}`))
  }

  it("returns a valid response", async () => {
    reply(200, { id: "1", price: "10" })

    await expect(getOffer("1")).resolves.toEqual({ id: "1", price: "10" })
  })

  it("rejects a malformed response", async () => {
    reply(200, { id: "1", price: 10 })

    await expect(getOffer("1")).rejects.toBeInstanceOf(ZodError)
  })
})

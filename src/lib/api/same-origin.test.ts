import { describe, expect, it } from "vitest"

import { assertSameOrigin } from "./same-origin"

function requestFrom(origin?: string): Request {
  const request = new Request("http://localhost:3000/api/test", {
    method: "POST",
  })
  if (origin) request.headers.set("origin", origin)
  return request
}

describe("assertSameOrigin", () => {
  it("accepts the app", () => {
    expect(() =>
      assertSameOrigin(requestFrom("http://localhost:3000"))
    ).not.toThrow()
  })

  it.each([
    undefined,
    "null",
    "https://localhost:3000",
    "http://localhost:3001",
    "http://localhost:3000.evil.example",
  ])("rejects %s", (origin) => {
    expect(() => assertSameOrigin(requestFrom(origin))).toThrow(
      expect.objectContaining({ status: 403, code: "ORIGIN_NOT_ALLOWED" })
    )
  })
})

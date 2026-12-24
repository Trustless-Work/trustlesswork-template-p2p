import { describe, expect, it } from "vitest"

import nextConfig from "./next.config"

/** The last matching rule wins for the same key, and a route cannot replace a config header. */
async function cspFor(path: string): Promise<string | undefined> {
  const rules = (await nextConfig("phase-production-build").headers?.()) ?? []
  let value: string | undefined
  for (const rule of rules) {
    const pattern = new RegExp(
      `^${rule.source.replace(":path*", ".*").replace(/:[a-zA-Z]+/g, "[^/]+")}$`
    )
    if (!pattern.test(path)) continue
    value =
      rule.headers.find(({ key }) => key === "Content-Security-Policy")
        ?.value ?? value
  }
  return value
}

describe("Content-Security-Policy of next.config.ts", () => {
  it("sandboxes a served evidence file (FR-020)", async () => {
    expect(await cspFor("/api/orders/abc/evidence/def")).toBe("sandbox")
  })

  it.each(["/", "/orders/abc", "/api/orders/abc/evidence"])(
    "keeps the app policy on %s",
    async (path) => {
      expect(await cspFor(path)).toMatch(/^default-src 'self'/)
    }
  )
})

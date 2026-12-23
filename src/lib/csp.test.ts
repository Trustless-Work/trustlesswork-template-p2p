import { describe, expect, it } from "vitest"

import { buildCsp } from "./csp"

const production = buildCsp({ isDevelopment: false, isHttps: true })

function sourcesOf(policy: string, directive: string): string[] {
  const line = policy.split("; ").find((part) => part.startsWith(directive))
  return line?.split(" ").slice(1) ?? []
}

describe("buildCsp", () => {
  it("frames only the wallet vault, and nobody frames the app", () => {
    expect(sourcesOf(production, "frame-src")).toEqual([
      "https://vault.cavos.xyz",
    ])
    expect(sourcesOf(production, "frame-ancestors")).toEqual(["'none'"])
  })

  it("never allows a whole scheme or every host in production", () => {
    const sources = production.split(/;? /)

    expect(sources).not.toContain("*")
    expect(sources).not.toContain("https:")
    expect(sources).not.toContain("ws:")
    expect(sources).not.toContain("'unsafe-eval'")
  })

  it("lets the development server work", () => {
    const development = buildCsp({ isDevelopment: true, isHttps: false })

    expect(sourcesOf(development, "script-src")).toContain("'unsafe-eval'")
    expect(sourcesOf(development, "connect-src")).toContain("ws:")
  })

  it("upgrades requests only when the app is served over https", () => {
    expect(production).toContain("upgrade-insecure-requests")
    expect(buildCsp({ isDevelopment: false, isHttps: false })).not.toContain(
      "upgrade-insecure-requests"
    )
  })
})

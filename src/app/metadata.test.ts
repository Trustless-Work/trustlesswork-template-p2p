import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"

vi.mock("next/font/google", () => ({
  Archivo: () => ({ variable: "" }),
  IBM_Plex_Mono: () => ({ variable: "" }),
}))
vi.mock("@/features/landing/views/landing-view", () => ({
  LandingView: () => null,
}))

import { metadata as appMetadata } from "./(wallet)/layout"
import { metadata as rootMetadata } from "./layout"
import { metadata as landingMetadata } from "./page"
import robots from "./robots"
import sitemap from "./sitemap"

describe("metadata", () => {
  it("resolves addresses from the configured app URL", () => {
    expect(String(rootMetadata.metadataBase)).toBe("http://localhost:3000/")
  })

  it("has the title and a description that fits a search result", () => {
    expect(rootMetadata.title).toBe("Trustless Work P2P Template")
    expect(rootMetadata.description!.length).toBeLessThanOrEqual(160)
  })

  it("gives the canonical address to the landing only", () => {
    expect(landingMetadata.alternates?.canonical).toBe("/")
    expect(rootMetadata.alternates).toBeUndefined()
  })

  it("keeps app pages out of search engines, and the landing in", () => {
    expect(appMetadata.robots).toEqual({ index: false, follow: false })
    expect(rootMetadata.robots).toBeUndefined()
    expect(landingMetadata.robots).toBeUndefined()
  })

  it("lists only the landing in the sitemap, and robots points to it", () => {
    expect(sitemap()).toEqual([{ url: "http://localhost:3000/" }])
    expect(robots().sitemap).toBe("http://localhost:3000/sitemap.xml")
  })

  it("does not block app pages, or their noindex would never be read", () => {
    expect(robots().rules).toEqual({
      userAgent: "*",
      allow: "/",
      disallow: "/api/",
    })
  })

  it("has a 1200 × 630 preview image with its text", () => {
    const png = readFileSync("src/app/opengraph-image.png")

    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
    expect(existsSync("src/app/opengraph-image.alt.txt")).toBe(true)
  })
})

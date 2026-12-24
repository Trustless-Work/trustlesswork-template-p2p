// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  cavosLinks,
  externalLinks,
  internalLinks,
  trustlessWorkLinks,
} from "../links"
import { LandingView } from "./landing-view"

vi.mock("next/link", () => ({
  default: ({
    prefetch,
    ...props
  }: React.ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a data-prefetch={prefetch} {...props} />
  ),
}))

const hrefs = (root: ParentNode = document) =>
  [...root.querySelectorAll("a")].map((link) => link.getAttribute("href"))

describe("LandingView", () => {
  beforeEach(() => {
    render(<LandingView />)
  })
  afterEach(cleanup)

  it("has the parts of app-flow §3, in order", () => {
    const names = [...document.querySelectorAll("section")].map((section) =>
      section.getAttribute("aria-labelledby")
    )

    expect(names).toEqual([
      "hero",
      "why",
      "how",
      "trustless-work",
      "cavos",
      "get-started",
      "notice",
    ])
    for (const id of names) expect(document.getElementById(id!)).not.toBeNull()
  })

  it("has one h1 and never skips a heading level", () => {
    const levels = screen
      .getAllByRole("heading")
      .map((heading) => Number(heading.tagName[1]))

    expect(levels.filter((level) => level === 1)).toHaveLength(1)
    levels.forEach((level, index) => {
      expect(level - (levels[index - 1] ?? 0)).toBeLessThanOrEqual(1)
    })
  })

  it("keeps headlines within nine words, with one accent", () => {
    for (const headline of document.querySelectorAll("h1, h2")) {
      expect(headline.textContent!.split(/\s+/).length).toBeLessThanOrEqual(9)
      expect(headline.querySelectorAll(".text-primary")).toHaveLength(1)
    }
  })

  it("has a single primary action, Launch app to the sign-in page", () => {
    const primary = document.querySelectorAll(".bg-primary")

    expect(primary).toHaveLength(1)
    expect(primary[0].textContent).toBe("Launch app")
    expect(primary[0].getAttribute("href")).toBe("/login")
  })

  it("does not prefetch the app, which would load its wallet provider", () => {
    const link = screen.getByRole("link", { name: "Launch app" })

    expect(link.getAttribute("data-prefetch")).toBe("false")
  })

  it("says what is not ready and the limits of the template", () => {
    const hero = document.querySelector("section")!.textContent
    const notice = screen
      .getByRole("region", { name: /real money/i })
      .textContent!.toLowerCase()

    expect(hero).toContain("the escrow deposit are ready")
    expect(hero).toContain(
      "releasing the escrow and disputes are not built yet"
    )
    expect(notice).toContain("test network")
    expect(notice).toContain("not been audited")
  })

  it("credits both providers in their own section", () => {
    const trustlessWork = document.querySelector(
      "[aria-labelledby=trustless-work]"
    )!
    const cavos = document.querySelector("[aria-labelledby=cavos]")!

    expect(hrefs(trustlessWork)).toEqual(Object.values(trustlessWorkLinks))
    expect(hrefs(cavos)).toEqual(Object.values(cavosLinks))
  })

  it("takes every link from the links file and uses them all", () => {
    expect(new Set(hrefs())).toEqual(
      new Set([...Object.values(internalLinks), ...externalLinks])
    )
  })

  it("opens external links in a safe new tab, and says so", () => {
    for (const link of document.querySelectorAll("a[href^=http]")) {
      expect(link.getAttribute("target")).toBe("_blank")
      expect(link.getAttribute("rel")).toBe("noopener noreferrer")
      expect(link.textContent).toContain("opens in a new tab")
    }
  })

  it("has a copy button per command", () => {
    expect(screen.getAllByRole("button", { name: /^Copy: / })).toHaveLength(4)
  })
})

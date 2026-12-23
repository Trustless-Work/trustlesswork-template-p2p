// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AppNavigation } from "./app-navigation"

vi.mock("next/navigation", () => ({ usePathname: () => "/offers/new" }))

function linksFor(isArbiter: boolean) {
  render(<AppNavigation isArbiter={isArbiter} />)
  return within(screen.getByRole("navigation")).getAllByRole("link")
}

afterEach(cleanup)

describe("AppNavigation", () => {
  it("shows the sections of app-flow §2 and marks the current one", () => {
    const links = linksFor(false)

    expect(links.map(({ textContent }) => textContent)).toEqual([
      "Market",
      "My offers",
      "Orders",
      "Dashboard",
      "Profile",
    ])
    expect(
      links
        .filter((link) => link.getAttribute("aria-current") === "page")
        .map(({ textContent }) => textContent)
    ).toEqual(["My offers"])
  })

  it("shows Disputes only to the arbiter", () => {
    expect(linksFor(true).at(-1)?.getAttribute("href")).toBe("/arbiter")
  })
})

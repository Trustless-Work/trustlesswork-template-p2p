import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import { ACTORS, ORDER_STATES } from "./order"

const businessContext = readFileSync(
  new URL("../../docs/product/business-context.md", import.meta.url),
  "utf8"
)

function firstColumn(section: number, cell: RegExp): string[] {
  const body = businessContext
    .split(/^## /m)
    .find((part) => part.startsWith(`${section}. `))

  return (body ?? "").split("\n").flatMap((line) => cell.exec(line)?.[1] ?? [])
}

describe("order vocabulary", () => {
  it("§5: has exactly the documented states", () => {
    const documented = firstColumn(5, /^\| `([A-Z_]+)` \|/)

    expect(documented).toHaveLength(6)
    expect([...ORDER_STATES].sort()).toEqual(documented.sort())
  })

  it("§2: has exactly the documented roles", () => {
    const documented = firstColumn(2, /^\| \*\*(\w+)\*\* \|/).map((role) =>
      role.toLowerCase()
    )

    expect(documented).toHaveLength(4)
    expect([...ACTORS].sort()).toEqual(documented.sort())
  })
})

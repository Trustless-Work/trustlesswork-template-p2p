import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

/** Every source file of the app, without tests and generated code. */
function sources(dir = "src"): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory())
      return entry.name === "generated" ? [] : sources(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : []
  })
}

it("only recheckDeposit moves an order into custody (BR-01, T033)", () => {
  const movers = sources().filter((file) => {
    const text = readFileSync(file, "utf8")
    return /moveOrder\(\{[^}]*action: "DEPOSIT_VERIFIED"/.test(text)
  })

  expect(movers).toEqual([join("src", "server", "deposit-verification.ts")])
})

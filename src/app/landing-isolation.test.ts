import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { expect, it } from "vitest"

const IMPORT = /(?:from|import)\s+"((?:@\/|\.)[^"]+)"/g
const CANDIDATES = ["", ".ts", ".tsx", "/index.ts"]

function resolveImport(from: string, path: string): string | null {
  const base = path.startsWith("@/")
    ? resolve("src", path.slice(2))
    : resolve(dirname(from), path)

  for (const suffix of CANDIDATES) {
    try {
      readFileSync(base + suffix)
      return base + suffix
    } catch {
      continue
    }
  }
  return null
}

/** Every file that the page loads, directly or not. */
function filesOf(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry) || !/\.tsx?$/.test(entry)) return seen
  seen.add(entry)

  for (const [, path = ""] of readFileSync(entry, "utf8").matchAll(IMPORT)) {
    const file = resolveImport(entry, path)
    if (file) filesOf(file, seen)
  }
  return seen
}

function usesCavos(entry: string): boolean {
  return [...filesOf(resolve(entry))].some((file) =>
    readFileSync(file, "utf8").includes('from "@cavos/')
  )
}

it("the landing never loads the wallet", () => {
  expect(usesCavos("src/app/(wallet)/layout.tsx")).toBe(true)
  expect(usesCavos("src/app/layout.tsx")).toBe(false)
  expect(usesCavos("src/app/page.tsx")).toBe(false)
})

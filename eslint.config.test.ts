import { ESLint } from "eslint"
import { describe, expect, it } from "vitest"

const eslint = new ESLint()

async function lintRules(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.map(({ ruleId }) => ruleId ?? "parse-error")
}

describe("process.env rule", () => {
  it.each([
    "export const url = process.env.NEXT_PUBLIC_APP_URL",
    "export const { env } = process",
  ])("rejects %s", async (code) => {
    expect(await lintRules(code, "src/lib/example.ts")).toContain(
      "no-restricted-properties"
    )
  })

  it("rejects importing env from node:process", async () => {
    const code = 'export { env } from "node:process"'

    expect(await lintRules(code, "src/lib/example.ts")).toContain(
      "no-restricted-imports"
    )
  })

  it("allows the registry schemas", async () => {
    const code = "export const url = process.env.NEXT_PUBLIC_APP_URL"

    expect(await lintRules(code, "src/lib/env/client-env-schema.ts")).toEqual(
      []
    )
  })
})

describe("src/domain import rule", () => {
  it.each([
    "react",
    "@/lib/http",
    "@/features/orders",
    "../lib/http",
    "@/typescript",
  ])("rejects %s", async (source) => {
    expect(
      await lintRules(`export * from "${source}"`, "src/domain/example.ts")
    ).toContain("no-restricted-imports")
  })

  it.each(["@/types", "@/types/primitives", "./order"])(
    "allows %s",
    async (source) => {
      expect(
        await lintRules(`export * from "${source}"`, "src/domain/example.ts")
      ).toEqual([])
    }
  )
})

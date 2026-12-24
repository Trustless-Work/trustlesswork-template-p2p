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

describe("Cavos escrow helpers rule (FR-006)", () => {
  it.each([
    'export { deployEscrow } from "@cavos/kit"',
    'import { TrustlessWorkEscrow } from "@cavos/kit"; export const e = TrustlessWorkEscrow',
    'import type { EscrowState } from "@cavos/kit"; export type S = EscrowState',
    'import * as kit from "@cavos/kit"; export const k = kit',
  ])("rejects %s", async (code) => {
    expect(await lintRules(code, "src/features/custody/example.ts")).toContain(
      "no-restricted-imports"
    )
  })

  it("allows the wallet exports", async () => {
    const code = 'export { CavosStellar } from "@cavos/kit"'

    expect(await lintRules(code, "src/features/auth/example.ts")).toEqual([])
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

describe("order writer rule (BR-16)", () => {
  const WRITES = [
    'export const run = (tx) => tx.order.update({ data: { state: "COMPLETED" } })',
    "export const run = (db) => db.order.updateMany({})",
    "export const run = (db) => db.order.create({})",
    "export const run = (db) => db.orderTransition.create({})",
    "export const run = (db) => db.offer.update({ data: { orders: { update: {} } } })",
    'export const run = (db) => db.$executeRaw`UPDATE "Order" SET "state" = 1`',
  ]

  it.each(WRITES)("rejects %s", async (code) => {
    expect(await lintRules(code, "src/server/example.ts")).toContain(
      "no-restricted-syntax"
    )
  })

  it("allows its only writer, and reads anywhere", async () => {
    for (const code of WRITES) {
      expect(await lintRules(code, "src/server/order-transitions.ts")).toEqual(
        []
      )
    }
    expect(
      await lintRules(
        "export const run = (db) => db.order.findMany({ include: { transitions: true } })",
        "src/server/example.ts"
      )
    ).toEqual([])
  })
})

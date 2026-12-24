import { describe, expect, it } from "vitest"

import { OFFER_DIRECTIONS } from "@/domain/offer"
import { ORDER_STATES } from "@/domain/order"
import { OfferDirection, OrderState } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"

import { runPrisma } from "./testing/prisma-cli"

const TABLES = [
  "AuditLog",
  "AuthChallenge",
  "CancellationDeclaration",
  "ChatMessage",
  "Dispute",
  "Escrow",
  "EscrowTransaction",
  "Evidence",
  "MoneyMovement",
  "Offer",
  "OfferPaymentMethod",
  "Order",
  "OrderTransition",
  "PaymentAccount",
  "Session",
  "User",
  "WebhookEvent",
]

async function columnsOf(table: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ name: string }[]>`
    SELECT column_name AS name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table}
    ORDER BY column_name`
  return rows.map(({ name }) => name)
}

describe("database schema", () => {
  it("has exactly the 17 documented tables", async () => {
    const rows = await db.$queryRaw<{ name: string }[]>`
      SELECT table_name AS name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'`

    expect(rows.map(({ name }) => name).sort()).toEqual(TABLES)
  })

  it("has no difference from prisma/schema.prisma", () => {
    expect(() =>
      runPrisma(serverEnv.database.url, [
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema=prisma/schema.prisma",
        "--exit-code",
      ])
    ).not.toThrow()
  })

  it("OD-T19: keeps only a reference to the escrow", async () => {
    // reconciledAt is when our own reconciliation ran, not escrow data (F-13 data-model.md).
    expect(await columnsOf("Escrow")).toEqual([
      "contractId",
      "contractVersion",
      "createdAt",
      "deployTxHash",
      "id",
      "network",
      "orderId",
      "reconciledAt",
      "type",
    ])
  })

  it("OD-T20: keeps no copy of the webhook content", async () => {
    const columns = await columnsOf("WebhookEvent")

    expect(columns).toContain("contractId")
    expect(columns.join()).not.toMatch(/payload|data|body|escrow/i)
  })

  it("§5: uses the vocabulary of src/domain", () => {
    expect(Object.values(OrderState)).toEqual([...ORDER_STATES])
    expect(Object.values(OfferDirection).sort()).toEqual(
      [...OFFER_DIRECTIONS].sort()
    )
  })
})

import { PrismaPg } from "@prisma/adapter-pg"
import type { TestProject } from "vitest/node"

import { PrismaClient } from "../../../generated/prisma/client"
import { runPrisma } from "./prisma-cli"

/** Creates the test database again and applies the real migrations. */
export default async function setup(project: TestProject): Promise<void> {
  const testUrl = new URL(project.config.env.DATABASE_URL ?? "")
  const database = testUrl.pathname.slice(1)
  if (!database.endsWith("_test")) {
    throw new Error(`Refusing to delete the database "${database}"`)
  }

  const serverUrl = new URL(testUrl)
  serverUrl.pathname = "/postgres"
  const server = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: serverUrl.toString(),
      connectionTimeoutMillis: 5_000,
    }),
  })

  try {
    await server.$executeRawUnsafe(
      `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`
    )
    await server.$executeRawUnsafe(`CREATE DATABASE "${database}"`)
  } finally {
    await server.$disconnect()
  }

  runPrisma(testUrl.toString(), ["migrate", "deploy"])
}

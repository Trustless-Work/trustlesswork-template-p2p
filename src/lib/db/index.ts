import "server-only"

import { PrismaPg } from "@prisma/adapter-pg"

import { PrismaClient } from "@/generated/prisma/client"
import { serverEnv } from "@/lib/env/server"

const CONNECTION_TIMEOUT_MS = 5_000

const globalForDb = globalThis as typeof globalThis & { db?: PrismaClient }

function createClient(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: serverEnv.database.url,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    }),
  })
}

export const db = globalForDb.db ?? createClient()

// A development reload runs this module again: reuse the client and its connections.
if (serverEnv.runtime.nodeEnv !== "production") globalForDb.db = db

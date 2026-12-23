import "server-only"

import { randomBytes } from "node:crypto"

import type { AuthChallenge } from "@/generated/prisma/client"
import { db } from "@/lib/db"
import { clientEnv } from "@/lib/env"
import type { StellarAccountAddress } from "@/types"

const LIFETIME_MS = 5 * 60_000
const NONCE_BYTES = 16
const MAX_OPEN_PER_ADDRESS = 5

function buildMessage(
  address: StellarAccountAddress,
  issuedAt: Date,
  expiresAt: Date
): string {
  return [
    `${new URL(clientEnv.app.url).host} wants you to sign in with your Stellar account:`,
    address,
    "",
    "Signing proves that this wallet is yours. It moves no funds.",
    "",
    `Network: ${clientEnv.stellar.network}`,
    `Nonce: ${randomBytes(NONCE_BYTES).toString("hex")}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`,
  ].join("\n")
}

/**
 * Past the limit the oldest open challenges are deleted. Refusing instead would let anyone who
 * knows an address keep its owner out.
 */
export async function createChallenge(
  address: StellarAccountAddress
): Promise<AuthChallenge> {
  const now = new Date()
  const expiresAt = new Date(now.getTime() + LIFETIME_MS)

  await db.authChallenge.deleteMany({ where: { expiresAt: { lte: now } } })

  const challenge = await db.authChallenge.create({
    data: {
      walletAddress: address,
      message: buildMessage(address, now, expiresAt),
      expiresAt,
    },
  })

  const surplus = await db.authChallenge.findMany({
    where: { walletAddress: address, consumedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: MAX_OPEN_PER_ADDRESS,
    select: { id: true },
  })
  if (surplus.length > 0) {
    await db.authChallenge.deleteMany({
      where: { id: { in: surplus.map(({ id }) => id) } },
    })
  }

  return challenge
}

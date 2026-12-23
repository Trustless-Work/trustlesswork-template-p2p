import "server-only"

import { createHash, randomBytes } from "node:crypto"
import { cache } from "react"
import { cookies } from "next/headers"
import type { NextRequest } from "next/server"

import type { AuthChallenge } from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"

import { SESSION_COOKIE, SESSION_LIFETIME_MS } from "./session-cookie"

const TOKEN_BYTES = 32

export interface AuthSession {
  readonly id: string
  readonly userId: string
  readonly walletAddress: string
  readonly displayName: string | null
  readonly isArbiter: boolean
}

function hashOf(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

function toAuthSession(session: {
  id: string
  user: { id: string; walletAddress: string; displayName: string | null }
}): AuthSession {
  const { id: userId, walletAddress, displayName } = session.user

  return {
    id: session.id,
    userId,
    walletAddress,
    displayName,
    // Never stored: changing the variable changes the arbiter (OD-B06).
    isArbiter: walletAddress === serverEnv.escrow.arbiterAddress,
  }
}

/**
 * Uses the challenge and opens the session of its address, creating the user the first time. Null when
 * the challenge was used or expired: of two simultaneous calls, only one gets a session.
 */
export function openSession(
  challenge: Pick<AuthChallenge, "id" | "walletAddress">
): Promise<{ session: AuthSession; token: string } | null> {
  const now = new Date()
  const token = randomBytes(TOKEN_BYTES).toString("base64url")

  return db.$transaction(async (tx) => {
    const { count } = await tx.authChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    })
    if (count === 0) return null

    const { walletAddress } = challenge
    const user = await tx.user.upsert({
      where: { walletAddress },
      create: { walletAddress },
      update: {},
    })
    const session = await tx.session.create({
      data: {
        userId: user.id,
        tokenHash: hashOf(token),
        expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
      },
      include: { user: true },
    })

    return { session: toAuthSession(session), token }
  })
}

export async function findSession(
  token: string | undefined
): Promise<AuthSession | null> {
  if (!token) return null

  const session = await db.session.findFirst({
    where: {
      tokenHash: hashOf(token),
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: { user: true },
  })
  return session && toAuthSession(session)
}

/** For endpoints. The caller's identity is what this returns, never what the request says. */
export async function requireSession(
  request: NextRequest
): Promise<AuthSession> {
  const session = await findSession(request.cookies.get(SESSION_COOKIE)?.value)
  if (!session) throw new ApiError(401, "UNAUTHENTICATED", "Sign in first")
  return session
}

export async function requireArbiter(
  request: NextRequest
): Promise<AuthSession> {
  const session = await requireSession(request)
  if (!session.isArbiter) {
    throw new ApiError(403, "ARBITER_ONLY", "Only the arbiter can do this")
  }
  return session
}

/** For pages and layouts: read once per request. */
export const getPageSession = cache(async (): Promise<AuthSession | null> => {
  const cookieStore = await cookies()
  return findSession(cookieStore.get(SESSION_COOKIE)?.value)
})

export async function revokeSession(id: string): Promise<void> {
  await db.session.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

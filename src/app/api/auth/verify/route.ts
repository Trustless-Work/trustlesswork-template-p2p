import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"

import { ApiError } from "@/lib/api/api-error"
import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { findSession, openSession, revokeSession } from "@/lib/auth/session"
import { SESSION_COOKIE, setSessionCookie } from "@/lib/auth/session-cookie"
import { toUserResponse } from "@/lib/auth/user-response"
import { isWalletSignature } from "@/lib/auth/wallet-signature"
import { db } from "@/lib/db"

const SIGNATURE_BYTES = 64

const bodySchema = z.object({
  challengeId: z.uuid(),
  signature: z
    .base64()
    .transform((value) => Buffer.from(value, "base64"))
    .refine((bytes) => bytes.length === SIGNATURE_BYTES),
})

function challengeInvalid(): ApiError {
  return new ApiError(
    401,
    "CHALLENGE_INVALID",
    "This sign-in expired. Try again"
  )
}

/** Public: the second step of sign-in. The address is the stored one, never one sent here. */
export const POST = withRequest(
  { action: "auth.verify", entityType: "Session" },
  async (
    request: NextRequest,
    _context: RouteContext<"/api/auth/verify">,
    { audit }
  ) => {
    assertSameOrigin(request)
    const { challengeId, signature } = await parseBody(request, bodySchema)

    const challenge = await db.authChallenge.findUnique({
      where: { id: challengeId },
    })
    if (!challenge) throw challengeInvalid()

    const { walletAddress, message } = challenge
    if (!isWalletSignature(walletAddress, message, signature)) {
      throw new ApiError(
        401,
        "SIGNATURE_INVALID",
        "The signature does not match the wallet"
      )
    }

    const opened = await openSession(challenge)
    if (!opened) throw challengeInvalid()

    const { session, token } = opened
    audit.setEntity(session.id)
    audit.addMetadata({ userId: session.userId })

    const previous = await findSession(
      request.cookies.get(SESSION_COOKIE)?.value
    )
    if (previous) await revokeSession(previous.id)

    const response = NextResponse.json(toUserResponse(session))
    setSessionCookie(response, token)
    return response
  }
)

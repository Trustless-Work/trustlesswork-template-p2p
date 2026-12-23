import { http, HttpError } from "@/lib/http"

import {
  challengeResponseSchema,
  sessionUserSchema,
  type SessionUser,
} from "../schemas/session.schema"

/** The part of the wallet that proves its address. */
export interface SigningWallet {
  readonly address: string
  signMessage(message: string): Promise<{ signature: Uint8Array }>
}

async function findCurrentUser(): Promise<SessionUser | null> {
  try {
    return sessionUserSchema.parse(await http.get("/api/me"))
  } catch (error) {
    if (error instanceof HttpError && error.kind === "unauthorized") return null
    throw error
  }
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

/** Opens the session of the wallet, unless this browser already has it. */
export async function openSession(wallet: SigningWallet): Promise<SessionUser> {
  const current = await findCurrentUser()
  if (current?.walletAddress === wallet.address) return current

  const { challengeId, message } = challengeResponseSchema.parse(
    await http.post("/api/auth/challenge", { address: wallet.address })
  )
  const { signature } = await wallet.signMessage(message)

  return sessionUserSchema.parse(
    await http.post("/api/auth/verify", {
      challengeId,
      signature: toBase64(signature),
    })
  )
}

export async function closeSession(): Promise<void> {
  await http.post("/api/auth/logout")
}

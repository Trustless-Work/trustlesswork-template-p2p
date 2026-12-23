import { Keypair } from "@stellar/stellar-sdk"

import { db } from "@/lib/db"

import { openSession } from "../session"

/** A session of the address, without going through the wallet. */
export async function createSession(address = Keypair.random().publicKey()) {
  const challenge = await db.authChallenge.create({
    data: {
      walletAddress: address,
      message: "test",
      expiresAt: new Date(Date.now() + 60_000),
    },
  })
  const opened = await openSession(challenge)
  if (!opened) throw new Error("The test challenge was not usable")
  return opened
}

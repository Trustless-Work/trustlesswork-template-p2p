import "server-only"

import type { AuthSession } from "./session"

/** What the browser may know about its own session. */
export function toUserResponse({
  userId,
  walletAddress,
  isArbiter,
}: AuthSession) {
  return { id: userId, walletAddress, isArbiter }
}

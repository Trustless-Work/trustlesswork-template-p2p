import "server-only"

import { createHash } from "node:crypto"

/** SHA-256 of the exact bytes stored, as 64 lowercase hex characters (`Evidence.sha256`, FR-009). */
export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

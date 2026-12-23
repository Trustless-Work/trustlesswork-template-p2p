import "server-only"

import { clientEnv } from "@/lib/env"

import { ApiError } from "./api-error"

const APP_ORIGIN = new URL(clientEnv.app.url).origin

/** Call it first in every mutating route. Browsers always send `Origin` with these methods. */
export function assertSameOrigin(request: Request): void {
  if (request.headers.get("origin") !== APP_ORIGIN) {
    throw new ApiError(
      403,
      "ORIGIN_NOT_ALLOWED",
      "This request must come from the app"
    )
  }
}

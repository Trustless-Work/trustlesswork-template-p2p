import type { NextConfig } from "next"
import { PHASE_DEVELOPMENT_SERVER } from "next/constants"

import { buildCsp } from "./src/lib/csp"
import { clientEnv } from "./src/lib/env"
import "./src/lib/env/env"

export default function nextConfig(phase: string): NextConfig {
  const csp = buildCsp({
    isDevelopment: phase === PHASE_DEVELOPMENT_SERVER,
    isHttps: clientEnv.app.url.startsWith("https:"),
  })

  return {
    async headers() {
      return [
        {
          source: "/:path*",
          headers: [{ key: "Content-Security-Policy", value: csp }],
        },
        {
          // A served evidence file runs in a sandbox, never in the origin of the app (FR-020). A
          // header from this config is set before the route's own, which Next then drops, so the
          // rule must be here; as the later rule for the same key, it replaces the one above.
          source: "/api/orders/:id/evidence/:evidenceId",
          headers: [{ key: "Content-Security-Policy", value: "sandbox" }],
        },
      ]
    },
  }
}

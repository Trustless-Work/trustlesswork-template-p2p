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
      ]
    },
  }
}

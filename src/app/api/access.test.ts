import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import { writeAuditLog } from "@/lib/api/audit-log"

vi.mock("@/lib/api/audit-log", () => ({ writeAuditLog: vi.fn() }))

/** Each one says why in its own file (BFF_SECURITY). Anything else must require a session. */
const PUBLIC_ROUTES = [
  "./auth/challenge/route.ts",
  "./auth/logout/route.ts",
  "./auth/verify/route.ts",
  "./webhooks/trustless-work/route.ts",
]
/** Called by a server, not a browser: the signature is the authentication, never the origin. */
const SIGNED_ROUTES = ["./webhooks/trustless-work/route.ts"]
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const
const MUTATING = ["POST", "PUT", "PATCH", "DELETE"]

type Handler = (request: NextRequest, context: unknown) => Promise<Response>
type RouteModule = Partial<Record<(typeof METHODS)[number], Handler>>

const routes = import.meta.glob<RouteModule>("./**/route.ts", { eager: true })
const handlers = Object.entries(routes).flatMap(([file, route]) =>
  METHODS.flatMap((method) => {
    const handler = route[method]
    return handler ? [{ file, method, handler }] : []
  })
)

function call(method: string, handler: Handler, origin: string) {
  const request = new NextRequest("http://localhost:3000/api/test", {
    method,
    headers: { origin },
  })
  return handler(request, { params: Promise.resolve({}) })
}

describe("every endpoint", () => {
  it("is found by this test", () => {
    expect(handlers.length).toBeGreaterThanOrEqual(4)
  })

  it.each(handlers.filter(({ file }) => !PUBLIC_ROUTES.includes(file)))(
    "$method $file answers 401 without a session",
    async ({ method, handler }) => {
      const response = await call(method, handler, "http://localhost:3000")

      expect(response.status).toBe(401)
    }
  )

  it.each(
    handlers.filter(
      ({ file, method }) =>
        MUTATING.includes(method) && !SIGNED_ROUTES.includes(file)
    )
  )(
    "$method $file answers 403 to another site, and audits it",
    async ({ method, handler }) => {
      const response = await call(method, handler, "https://evil.example")

      expect(response.status).toBe(403)
      // Only a signed route opts out of the audit entry (`audit: false`): a refusal there writes nothing.
      expect(writeAuditLog).toHaveBeenCalledOnce()
    }
  )
})

afterEach(() => {
  vi.mocked(writeAuditLog).mockClear()
})

describe("evidence (FR-016)", () => {
  const evidenceRoutes = Object.entries(routes).filter(([file]) =>
    file.startsWith("./orders/[id]/evidence/")
  )

  it("is found by this test", () => {
    expect(evidenceRoutes.map(([file]) => file)).toContain(
      "./orders/[id]/evidence/route.ts"
    )
  })

  it.each(evidenceRoutes)("%s cannot change or delete it", (_, route) => {
    expect(Object.keys(route)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(PUT|PATCH|DELETE)$/)])
    )
  })
})

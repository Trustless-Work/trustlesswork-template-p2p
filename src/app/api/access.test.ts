import { NextRequest } from "next/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api/audit-log", () => ({ writeAuditLog: vi.fn() }))

/** Each one says why in its own file (BFF_SECURITY). Anything else must require a session. */
const PUBLIC_ROUTES = [
  "./auth/challenge/route.ts",
  "./auth/logout/route.ts",
  "./auth/verify/route.ts",
]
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

  it.each(handlers.filter(({ method }) => MUTATING.includes(method)))(
    "$method $file answers 403 to another site",
    async ({ method, handler }) => {
      const response = await call(method, handler, "https://evil.example")

      expect(response.status).toBe(403)
    }
  )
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

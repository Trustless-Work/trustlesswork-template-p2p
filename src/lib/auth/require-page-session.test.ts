import { beforeEach, describe, expect, it, vi } from "vitest"

import { requirePageSession } from "./require-page-session"
import { getPageSession } from "./session"

const request = vi.hoisted(() => ({ path: "/", hasCookie: false }))
vi.mock("next/headers", () => ({
  cookies: async () => ({ has: () => request.hasCookie }),
  headers: async () => new Headers({ "x-requested-path": request.path }),
}))
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect ${path}`)
  },
}))
vi.mock("./session", () => ({ getPageSession: vi.fn() }))

beforeEach(() => {
  vi.mocked(getPageSession).mockResolvedValue(null)
  Object.assign(request, { path: "/orders/1?tab=chat", hasCookie: false })
})

describe("requirePageSession", () => {
  it("without a session it goes to sign-in and keeps the page", async () => {
    await expect(requirePageSession()).rejects.toThrow(
      /^redirect \/login\?next=%2Forders%2F1%3Ftab%3Dchat$/
    )
  })

  it("explains it only when there was a session", async () => {
    Object.assign(request, { path: "/market", hasCookie: true })

    await expect(requirePageSession()).rejects.toThrow(
      /^redirect \/login\?reason=session_expired$/
    )
  })

  it("never sends to another site", async () => {
    request.path = "//evil.example"
    await expect(requirePageSession()).rejects.toThrow(/^redirect \/login$/)
  })
})

import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"

import { GET, PATCH } from "./route"

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

function request(token: string, body?: unknown) {
  return new NextRequest("http://localhost:3000/api/me", {
    method: body === undefined ? "GET" : "PATCH",
    headers: {
      origin: "http://localhost:3000",
      cookie: `p2p_session=${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const context = { params: Promise.resolve({}) }

describe("PATCH /api/me", () => {
  it("saves the clean name of the user of the session, and only that", async () => {
    const { session, token } = await createSession()
    const other = await createSession()

    const response = await PATCH(
      request(token, {
        displayName: "  Ana   Pérez ",
        id: other.session.userId,
        walletAddress: other.session.walletAddress,
      }),
      context
    )

    const expected = {
      id: session.userId,
      walletAddress: session.walletAddress,
      displayName: "Ana Pérez",
      isArbiter: false,
    }
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(expected)
    expect(await (await GET(request(token), context)).json()).toEqual({
      ...expected,
      buyerPausedUntil: null,
    })
    const untouched = await db.user.findUniqueOrThrow({
      where: { id: other.session.userId },
    })
    expect(untouched.displayName).toBeNull()
  })

  it.each([null, "", "   "])("removes the name with %j", async (empty) => {
    const { session, token } = await createSession()
    await PATCH(request(token, { displayName: "Ana" }), context)

    await PATCH(request(token, { displayName: empty }), context)

    const user = await db.user.findUniqueOrThrow({
      where: { id: session.userId },
    })
    expect(user.displayName).toBeNull()
  })

  it.each(["A", "x".repeat(41), "evil\u202Ename", 7, undefined])(
    "rejects %j",
    async (displayName) => {
      const { token } = await createSession()

      const response = await PATCH(request(token, { displayName }), context)

      expect(response.status).toBe(400)
    }
  )

  it("records the change without the name", async () => {
    const { session, token } = await createSession()
    await PATCH(request(token, { displayName: "Ana Pérez" }), context)

    const entries = await db.auditLog.findMany({
      where: { entityId: session.userId, action: "user.update" },
    })

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      actorId: session.userId,
      actorRole: null,
    })
    expect(JSON.stringify(entries)).not.toContain("Ana")
  })
})

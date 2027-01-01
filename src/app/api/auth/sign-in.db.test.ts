import { createHash } from "node:crypto"
import { Keypair } from "@stellar/stellar-sdk"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createSession } from "@/lib/auth/testing/sign-in"
import { requireArbiter } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"

import { GET as me } from "../me/route"
import { POST as challenge } from "./challenge/route"
import { POST as logout } from "./logout/route"
import { POST as verify } from "./verify/route"

const FIVE_MINUTES_MS = 5 * 60_000
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60_000

let wallet: Keypair

beforeEach(() => {
  wallet = Keypair.random()
  vi.spyOn(console, "info").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function send(path: string, body?: unknown, token?: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/${path}`, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      ...(token && { cookie: `p2p_session=${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const context = { params: Promise.resolve({}) }

function readMe(token?: string) {
  const headers = token ? { cookie: `p2p_session=${token}` } : undefined
  return me(
    new NextRequest("http://localhost:3000/api/me", { headers }),
    context
  )
}

async function askChallenge(address = wallet.publicKey()) {
  const response = await challenge(send("auth/challenge", { address }), context)
  return (await response.json()) as { challengeId: string; message: string }
}

function sign(message: string, signer = wallet): string {
  const bytes = Buffer.from(
    `Cavos Signed Message:\n${Buffer.byteLength(message)}\n${message}`
  )
  return Buffer.from(signer.sign(bytes)).toString("base64")
}

function sendVerify(challengeId: string, signature: string, token?: string) {
  return verify(send("auth/verify", { challengeId, signature }, token), context)
}

function tokenOf(response: Response): string {
  const [, token] =
    /p2p_session=([^;]*)/.exec(response.headers.get("set-cookie") ?? "") ?? []
  return token ?? ""
}

function countSessions(): Promise<number> {
  return db.session.count({
    where: { user: { walletAddress: wallet.publicKey() } },
  })
}

describe("sign-in", () => {
  it("opens a session for the owner of the address, creating the user once", async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { challengeId, message } = await askChallenge()
      const response = await sendVerify(challengeId, sign(message))
      const body: unknown = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({
        id: expect.any(String),
        walletAddress: wallet.publicKey(),
        displayName: null,
        isArbiter: false,
      })
      const current = await readMe(tokenOf(response))
      // GET /api/me adds the end of the buyer pause (F-06 contract §3).
      await expect(current.json()).resolves.toEqual({
        ...(body as object),
        buyerPausedUntil: null,
      })
    }

    await expect(
      db.user.count({ where: { walletAddress: wallet.publicKey() } })
    ).resolves.toBe(1)
  })

  it("says in the message what is signed, for whom and until when", async () => {
    const { message } = await askChallenge()

    expect(message).toMatch(/^localhost:3000 wants you to sign in/)
    expect(message).toContain(`\n${wallet.publicKey()}\n`)
    expect(message).toContain("\nNetwork: testnet\n")
    expect(message).toMatch(/\nNonce: [0-9a-f]{32}\n/)
    const [issued, expires] = ["Issued At", "Expiration Time"].map((name) =>
      Date.parse(new RegExp(`${name}: (.*)`).exec(message)?.[1] ?? "")
    )
    expect((expires ?? 0) - (issued ?? 0)).toBe(FIVE_MINUTES_MS)
  })

  it("keeps the token out of the database and of scripts", async () => {
    const { challengeId, message } = await askChallenge()
    const response = await sendVerify(challengeId, sign(message))
    const token = tokenOf(response)
    const cookie = response.headers.get("set-cookie") ?? ""

    expect(Buffer.from(token, "base64url")).toHaveLength(32)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=lax/i)
    expect(cookie).toContain("Max-Age=604800")
    const { tokenHash } = await db.session.findFirstOrThrow({
      where: { user: { walletAddress: wallet.publicKey() } },
    })
    expect(tokenHash).toBe(createHash("sha256").update(token).digest("hex"))
  })

  it("two simultaneous uses of one signature open one session", async () => {
    const { challengeId, message } = await askChallenge()
    const signature = sign(message)

    const responses = await Promise.all(
      Array.from({ length: 4 }, () => sendVerify(challengeId, signature))
    )

    expect(responses.map(({ status }) => status).sort()).toEqual([
      200, 401, 401, 401,
    ])
    await expect(countSessions()).resolves.toBe(1)
  })

  it("rejects a used challenge", async () => {
    const { challengeId, message } = await askChallenge()
    await sendVerify(challengeId, sign(message))

    const response = await sendVerify(challengeId, sign(message))

    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toMatchObject({
      code: "CHALLENGE_INVALID",
    })
    await expect(countSessions()).resolves.toBe(1)
  })

  it("rejects an expired challenge", async () => {
    const { challengeId, message } = await askChallenge()
    vi.useFakeTimers({
      now: Date.now() + FIVE_MINUTES_MS,
      toFake: ["Date"],
    })

    const response = await sendVerify(challengeId, sign(message))

    expect(response.status).toBe(401)
    await expect(countSessions()).resolves.toBe(0)
  })

  it.each([
    ["an altered message", (message: string) => sign(`${message} `)],
    [
      "another network",
      (message: string) => sign(message.replace("testnet", "mainnet")),
    ],
    ["another wallet", (message: string) => sign(message, Keypair.random())],
    [
      "a message without the wallet prefix",
      (message: string) =>
        Buffer.from(wallet.sign(Buffer.from(message))).toString("base64"),
    ],
  ])("rejects the signature of %s", async (_name, signAs) => {
    const { challengeId, message } = await askChallenge()

    const response = await sendVerify(challengeId, signAs(message))

    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toMatchObject({
      code: "SIGNATURE_INVALID",
    })
    await expect(countSessions()).resolves.toBe(0)
  })

  it("rejects the signature of another challenge of the same wallet", async () => {
    const first = await askChallenge()
    const second = await askChallenge()

    const response = await sendVerify(second.challengeId, sign(first.message))

    expect(response.status).toBe(401)
  })

  it("rejects an address with a wrong checksum", async () => {
    const address = wallet.publicKey()
    const typo = address.slice(0, -1) + (address.endsWith("A") ? "B" : "A")

    const response = await challenge(
      send("auth/challenge", { address: typo }),
      context
    )

    expect(response.status).toBe(400)
  })

  it("keeps at most five open challenges per address, the newest ones", async () => {
    const issued = []
    for (let index = 0; index < 7; index++) issued.push(await askChallenge())

    const open = await db.authChallenge.findMany({
      where: { walletAddress: wallet.publicKey() },
      select: { id: true },
    })

    expect(open.map(({ id }) => id).sort()).toEqual(
      issued
        .slice(2)
        .map(({ challengeId }) => challengeId)
        .sort()
    )
  })

  it("replaces the session that this browser already had", async () => {
    const previous = await createSession()
    const { challengeId, message } = await askChallenge()

    await sendVerify(challengeId, sign(message), previous.token)

    expect((await readMe(previous.token)).status).toBe(401)
  })
})

describe("session", () => {
  it("answers 401 without a session, with an unknown one, and after seven days", async () => {
    const { token } = await createSession()

    expect((await readMe()).status).toBe(401)
    expect((await readMe("unknown")).status).toBe(401)
    expect((await readMe(token)).status).toBe(200)
    vi.useFakeTimers({ now: Date.now() + SEVEN_DAYS_MS, toFake: ["Date"] })
    expect((await readMe(token)).status).toBe(401)
  })

  it("sign-out revokes it and removes the cookie", async () => {
    const { token } = await createSession()

    const response = await logout(
      send("auth/logout", undefined, token),
      context
    )

    expect(response.status).toBe(204)
    expect(response.headers.get("set-cookie")).toMatch(/p2p_session=;/)
    expect((await readMe(token)).status).toBe(401)
  })

  it("sign-out does not touch the other sessions of the user", async () => {
    const address = wallet.publicKey()
    const [here, elsewhere] = [
      await createSession(address),
      await createSession(address),
    ]

    await logout(send("auth/logout", undefined, here.token), context)

    expect((await readMe(elsewhere.token)).status).toBe(200)
  })

  it("OD-B06: only the configured address is the arbiter", async () => {
    const address = wallet.publicKey()
    const arbiter = await createSession(address)
    const other = await createSession()
    const spy = vi.spyOn(serverEnv.escrow, "arbiterAddress", "get")

    spy.mockReturnValue(undefined)
    await expect(requireArbiter(send("x", {}, arbiter.token))).rejects.toThrow(
      expect.objectContaining({ status: 403 })
    )

    spy.mockReturnValue(address as never)
    await expect(
      requireArbiter(send("x", {}, arbiter.token))
    ).resolves.toMatchObject({ isArbiter: true, walletAddress: address })
    await expect(requireArbiter(send("x", {}, other.token))).rejects.toThrow(
      expect.objectContaining({ status: 403 })
    )
    await expect(requireArbiter(send("x"))).rejects.toThrow(
      expect.objectContaining({ status: 401 })
    )
  })
})

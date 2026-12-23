import { beforeEach, describe, expect, it, vi } from "vitest"

import { http, HttpError } from "@/lib/http"

import { openSession } from "./session.service"

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  http: { get: vi.fn(), post: vi.fn() },
}))

const user = { id: "1", walletAddress: "GWALLET", isArbiter: false }
const wallet = {
  address: "GWALLET",
  signMessage: vi.fn(async () => ({ signature: new Uint8Array([251, 255]) })),
}

function answerPosts() {
  vi.mocked(http.post).mockImplementation(async (path) =>
    path === "/api/auth/challenge"
      ? { challengeId: "c1", message: "the message" }
      : user
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  answerPosts()
})

describe("openSession", () => {
  it("signs the message of the server and sends the signature in base64", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "unauthorized", status: 401 })
    )

    await expect(openSession(wallet)).resolves.toEqual(user)

    expect(http.post).toHaveBeenCalledWith("/api/auth/challenge", {
      address: "GWALLET",
    })
    expect(wallet.signMessage).toHaveBeenCalledWith("the message")
    expect(http.post).toHaveBeenCalledWith("/api/auth/verify", {
      challengeId: "c1",
      signature: "+/8=",
    })
  })

  it("signs nothing when the session is already of this wallet", async () => {
    vi.mocked(http.get).mockResolvedValue(user)

    await openSession(wallet)

    expect(wallet.signMessage).not.toHaveBeenCalled()
  })

  it("signs again when the session is of another wallet", async () => {
    vi.mocked(http.get).mockResolvedValue({ ...user, walletAddress: "GOTHER" })

    await openSession(wallet)

    expect(wallet.signMessage).toHaveBeenCalled()
  })

  it("does not start a sign-in when the server is down", async () => {
    const down = new HttpError("x", { kind: "server", status: 500 })
    vi.mocked(http.get).mockRejectedValue(down)

    await expect(openSession(wallet)).rejects.toBe(down)
    expect(http.post).not.toHaveBeenCalled()
  })
})

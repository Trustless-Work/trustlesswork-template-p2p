// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  ADDRESS,
  createWrapper,
  fakeCavos,
  fakeWallet,
} from "@/hooks/testing/wallet"
import { useWallet } from "@/hooks/use-wallet"
import { http } from "@/lib/http"

import { useAppSession } from "./use-app-session"

const replace = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => router }))
const router = { replace }
vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))

const fetchMock = vi.fn<typeof fetch>()

function setup(overrides: Record<string, unknown> = {}) {
  const cavos = fakeCavos(overrides)
  vi.mocked(useWallet).mockReturnValue(cavos as never)
  const hook = renderHook(() => useAppSession(ADDRESS), {
    wrapper: createWrapper(),
  })
  return { ...hook, cavos }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal("fetch", fetchMock)
  fetchMock.mockImplementation(async () => new Response(null, { status: 204 }))
  window.history.replaceState({}, "", "/orders?tab=open")
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("useAppSession", () => {
  it("a 401 goes to sign-in, says why and keeps the page", async () => {
    setup()
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 401 })
    )

    await act(() => http.get("/api/orders").catch(() => null))

    expect(replace).toHaveBeenCalledWith(
      "/login?next=%2Forders%3Ftab%3Dopen&reason=session_expired"
    )
  })

  it("sign-out revokes the session, disconnects the wallet and says nothing", async () => {
    const { result, cavos } = setup({ wallet: fakeWallet() })

    await act(() => result.current.signOut())
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 401 })
    )
    await act(() => http.get("/api/orders").catch(() => null))

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/auth/logout")
    expect(cavos.logout).toHaveBeenCalled()
    expect(replace.mock.calls).toEqual([["/login"]])
  })

  it("stays signed in when the server could not revoke the session", async () => {
    fetchMock.mockRejectedValue(new Error("offline"))
    const { result, cavos } = setup({ wallet: fakeWallet() })

    await act(() => result.current.signOut())

    expect(cavos.logout).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(result.current.isSigningOut).toBe(false)
  })

  it("ends the session when the wallet of the browser is another one", async () => {
    setup({ wallet: fakeWallet({ address: "GOTHER" }) })

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/login?next=%2Forders%3Ftab%3Dopen")
    )
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/auth/logout")
  })

  it("does nothing while the wallet is the one of the session, or not connected", () => {
    setup({ wallet: fakeWallet() })
    setup()

    expect(fetchMock).not.toHaveBeenCalled()
  })
})

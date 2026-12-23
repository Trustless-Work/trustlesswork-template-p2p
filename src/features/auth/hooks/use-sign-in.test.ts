// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useWallet } from "@/hooks/use-wallet"

import { openSession } from "../services/session.service"
import { readWallet } from "../services/stellar.service"
import {
  ADDRESS,
  ASSET,
  createWrapper,
  fakeCavos,
  fakeWallet,
  status,
} from "../testing/wallet"
import { useSignIn } from "./use-sign-in"

const replace = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }))
vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))
vi.mock("../services/session.service", () => ({ openSession: vi.fn() }))
vi.mock("../services/stellar.service", () => ({ readWallet: vi.fn() }))

const READY = {
  exists: true,
  xlm: "100",
  hasTrustline: true,
  assetBalance: "0",
}

function setup(overrides: Record<string, unknown> = {}, next = "/orders") {
  const cavos = fakeCavos(overrides)
  vi.mocked(useWallet).mockReturnValue(cavos as never)
  const hook = renderHook(() => useSignIn({ next, asset: ASSET }), {
    wrapper: createWrapper(),
  })
  return { ...hook, cavos }
}

beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  vi.mocked(openSession).mockResolvedValue({
    id: "1",
    walletAddress: ADDRESS,
    isArbiter: false,
  })
  vi.mocked(readWallet).mockResolvedValue(READY)
})

afterEach(cleanup)

describe("useSignIn", () => {
  it("opens the session as soon as the wallet connects, once", async () => {
    const { result, rerender } = setup({ wallet: fakeWallet() })

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/orders"))
    // The kit connects again when its settings arrive, with another object for the same wallet.
    vi.mocked(useWallet).mockReturnValue(
      fakeCavos({ wallet: fakeWallet() }) as never
    )
    await act(async () => rerender())

    expect(result.current.stage).toBe("opening")
    expect(openSession).toHaveBeenCalledTimes(1)
  })

  it("sends a wallet that is not ready to prepare it, and keeps the page", async () => {
    vi.mocked(readWallet).mockResolvedValue({ ...READY, hasTrustline: false })
    setup({ wallet: fakeWallet() })

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/onboarding?next=%2Forders")
    )
  })

  it("does not block the entry when the network cannot be read", async () => {
    vi.mocked(readWallet).mockRejectedValue(new Error("down"))
    setup({ wallet: fakeWallet() })

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/orders"))
  })

  it("continues to the page saved before going to the provider", async () => {
    const before = setup({}, "/offers/new")
    await act(() => before.result.current.continueWith("google"))
    expect(before.cavos.login).toHaveBeenCalledWith("google")
    before.unmount()

    setup({ wallet: fakeWallet() }, "/market")

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/offers/new"))
  })

  it("offers a retry instead of repeating a signature that failed", async () => {
    vi.mocked(openSession).mockRejectedValueOnce(new Error("user rejected"))
    const { result } = setup({ wallet: fakeWallet() })
    await waitFor(() => expect(result.current.stage).toBe("failed"))
    expect(openSession).toHaveBeenCalledTimes(1)

    act(() => {
      result.current.retry()
    })

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/orders"))
  })

  it("does not ask for a signature when this browser has no key", () => {
    const { result } = setup({
      wallet: fakeWallet(),
      walletStatus: status({ isReady: false, needsDeviceApproval: true }),
    })

    expect(result.current.stage).toBe("restore")
    expect(openSession).not.toHaveBeenCalled()
  })

  it("frees the buttons and reports it when the provider cannot open", async () => {
    const { result } = setup({
      login: vi.fn(async () => {
        throw new Error("redirect_uri is not registered for this app")
      }),
    })

    await act(() => result.current.continueWith("github"))

    expect(result.current.provider).toBeNull()
    expect(result.current.error).toBeInstanceOf(Error)
  })

  it("frees the buttons when the person goes back from the provider", async () => {
    const { result } = setup()
    await act(() => result.current.continueWith("google"))
    expect(result.current.provider).toBe("google")

    act(() => {
      window.dispatchEvent(
        Object.assign(new Event("pageshow"), { persisted: true })
      )
    })

    expect(result.current.provider).toBeNull()
  })
})

// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper, fakeCavos } from "@/hooks/testing/wallet"
import { useWallet } from "@/hooks/use-wallet"

import { useEmailCode } from "./use-email-code"

vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))

const cavos = fakeCavos()

async function sendCode() {
  const hook = renderHook(useEmailCode, { wrapper: createWrapper() })
  await act(async () => hook.result.current.sendCode("ana@example.com"))
  await act(() => vi.advanceTimersByTimeAsync(0))
  return hook
}

async function tryCode(hook: Awaited<ReturnType<typeof sendCode>>) {
  await act(async () => {
    hook.result.current.verifyCode("abc123xyz")
  })
  await act(() => vi.advanceTimersByTimeAsync(0))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.mocked(useWallet).mockReturnValue(cavos as never)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("useEmailCode", () => {
  it("allows another code after 60 seconds, not before", async () => {
    const { result } = await sendCode()
    expect(result.current.email).toBe("ana@example.com")
    expect(result.current.secondsLeft).toBe(60)

    await act(() => vi.advanceTimersByTimeAsync(59_000))
    expect(result.current.secondsLeft).toBe(1)

    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(result.current.secondsLeft).toBe(0)
  })

  it("gives three attempts, and three more with a new code", async () => {
    cavos.verifyOtp.mockRejectedValue(new Error("That code is wrong"))
    const hook = await sendCode()

    for (const left of [2, 1, 0]) {
      await tryCode(hook)
      expect(hook.result.current.attemptsLeft).toBe(left)
    }
    expect(hook.result.current.error).toBeInstanceOf(Error)

    await act(async () => hook.result.current.sendCode("ana@example.com"))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(hook.result.current.attemptsLeft).toBe(3)
    expect(hook.result.current.error).toBeNull()
  })

  it("stays on the email when the code could not be sent", async () => {
    cavos.sendOtp.mockRejectedValueOnce(new Error("not supported"))
    const { result } = await sendCode()

    expect(result.current.email).toBeNull()
    expect(result.current.error).toBeInstanceOf(Error)
  })

  it("verifies against the address that received the code", async () => {
    cavos.verifyOtp.mockResolvedValue(undefined)
    await tryCode(await sendCode())

    expect(cavos.verifyOtp).toHaveBeenCalledWith("ana@example.com", "abc123xyz")
  })
})

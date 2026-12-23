// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ASSET, createWrapper, fakeCavos } from "@/hooks/testing/wallet"
import { useWallet } from "@/hooks/use-wallet"

import { SignInView } from "./sign-in-view"

const env = vi.hoisted(() => ({ appId: "app" as string | undefined }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }))
vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }))
vi.mock("@/lib/env", () => ({ clientEnv: { cavos: env } }))

function show(props = {}, overrides = {}) {
  const cavos = fakeCavos(overrides)
  vi.mocked(useWallet).mockReturnValue(cavos as never)
  render(<SignInView mode="login" next="/orders" asset={ASSET} {...props} />, {
    wrapper: createWrapper(),
  })
  return cavos
}

beforeEach(() => {
  env.appId = "app"
})

afterEach(cleanup)

describe("SignInView", () => {
  it("sends the code, then asks for it", async () => {
    const cavos = show()
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ana@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }))

    fireEvent.change(await screen.findByLabelText("Code"), {
      target: { value: "abc-123-xyz" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))

    await vi.waitFor(() =>
      expect(cavos.verifyOtp).toHaveBeenCalledWith(
        "ana@example.com",
        "abc123xyz"
      )
    )
  })

  it("does not send an email that is not valid", async () => {
    const cavos = show()
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }))

    expect((await screen.findByRole("alert")).textContent).toMatch(/valid/)
    expect(cavos.sendOtp).not.toHaveBeenCalled()
  })

  it("keeps the page to return to when changing to sign-up", () => {
    show()
    expect(
      screen.getByRole("link", { name: "Sign up" }).getAttribute("href")
    ).toBe("/signup?next=%2Forders")
  })

  it.each([
    ["session_expired", "Your session ended"],
    ["cancelled", "You cancelled"],
  ])("explains the arrival %s", (arrival, title) => {
    show({ arrival })
    expect(screen.getByText(title)).toBeTruthy()
  })

  it("shows why the provider's answer failed", () => {
    show({}, { authError: "This sign-in expired. Sign in again." })
    expect(screen.getByRole("alert").textContent).toMatch(/expired/)
  })

  it("without an App ID it says so, and offers no button that cannot work", () => {
    env.appId = undefined
    show()

    expect(screen.getByText("Sign-in is not configured")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

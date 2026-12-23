// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { SignOutContext } from "../hooks/use-sign-out"
import { SignOutView } from "./sign-out-view"

afterEach(cleanup)

it("uses the sign-out of the shell, once", () => {
  const signOut = vi.fn()
  const show = (isSigningOut: boolean) => (
    <SignOutContext value={{ signOut, isSigningOut }}>
      <SignOutView />
    </SignOutContext>
  )
  const { rerender } = render(show(false))
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
  expect(signOut).toHaveBeenCalledTimes(1)

  rerender(show(true))
  fireEvent.click(screen.getByRole("button", { name: "Signing out…" }))
  expect(signOut).toHaveBeenCalledTimes(1)
})

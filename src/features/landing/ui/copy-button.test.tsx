// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CopyButton } from "./copy-button"

const writeText = vi.fn()

const clickCopy = async () => {
  render(<CopyButton text="docker compose up" label="Start everything" />)
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Copy: Start everything" })
    )
  })
}

describe("CopyButton", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("navigator", { clipboard: { writeText } })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    writeText.mockReset()
  })

  it("copies the exact command and announces it, for a moment", async () => {
    writeText.mockResolvedValue(undefined)
    await clickCopy()

    expect(writeText).toHaveBeenCalledWith("docker compose up")
    expect(screen.getByRole("status").textContent).toBe("Copied")

    act(() => vi.runAllTimers())
    expect(screen.getByRole("status").textContent).toBe("")
  })

  it("says so when the browser refuses", async () => {
    writeText.mockRejectedValue(new Error("denied"))
    await clickCopy()

    expect(screen.getByRole("status").textContent).toBe("Not copied")
  })

  it("says so when there is no clipboard", async () => {
    vi.stubGlobal("navigator", {})
    await clickCopy()

    expect(screen.getByRole("status").textContent).toBe("Not copied")
  })
})

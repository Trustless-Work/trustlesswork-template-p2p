// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PayingWarning, type PayingWarningProps } from "./paying-warning"

const NOW = new Date("2027-01-01T12:00:00.000Z")
const SECOND = 1_000
const left = (ms: number) => new Date(NOW.getTime() + ms).toISOString()

function show(overrides: Partial<PayingWarningProps> = {}) {
  vi.useFakeTimers({ now: NOW })
  return render(
    <PayingWarning
      state="IN_CUSTODY"
      role="buyer"
      assetCode="USDC"
      deadlineAt={left(300 * SECOND)}
      clockOffset={0}
      isHeld={false}
      isSettling={false}
      {...overrides}
    />
  )
}

const WARNING =
  "Time is almost upIf you already paid, press I have paid now. After the limit the USDC returns to the seller and you can no longer open a dispute."

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("PayingWarning", () => {
  it.each([
    ["5:00", 300 * SECOND],
    ["4:59", 299 * SECOND],
  ])("FR-042, SC-008: the buyer reads it at %s left", (_, ms) => {
    const { container } = show({ deadlineAt: left(ms) })
    expect(container.textContent).toBe(WARNING)
    // Heard once through the countdown's region, not here (FR-034).
    expect(container.querySelector("[role], [aria-live]")).toBeNull()
  })

  it("FR-042: not at 5:01 left, and it appears by itself at 5:00", async () => {
    const { container } = show({ deadlineAt: left(301 * SECOND) })
    expect(container.textContent).toBe("")
    await act(() => vi.advanceTimersByTimeAsync(SECOND))
    expect(container.textContent).toBe(WARNING)
  })

  it.each([
    ["the seller", { role: "seller" as const }],
    ["a held order", { isHeld: true }],
    ["an order being closed", { isSettling: true }],
    ["after the deadline", { deadlineAt: left(0) }],
    ["another state", { state: "PAYMENT_MARKED" as const }],
  ])("FR-042: never for %s", (_, overrides) => {
    const { container } = show({ deadlineAt: left(60 * SECOND), ...overrides })
    expect(container.textContent).toBe("")
  })

  it("goes at the deadline", async () => {
    const { container } = show({ deadlineAt: left(SECOND) })
    expect(screen.getByText("Time is almost up")).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(SECOND))
    expect(container.textContent).toBe("")
  })
})

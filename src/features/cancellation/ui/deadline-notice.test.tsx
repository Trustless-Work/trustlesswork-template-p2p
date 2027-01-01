// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { DeadlineNotice, type DeadlineNoticeProps } from "./deadline-notice"

const NOW = new Date("2027-01-01T12:00:00.000Z")
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString()
const MINUTE = 60_000

function show(overrides: Partial<DeadlineNoticeProps> = {}) {
  return render(
    <DeadlineNotice
      state="CREATED"
      role="seller"
      assetCode="USDC"
      deadlineAt={at(6 * MINUTE)}
      clockOffset={0}
      isHeld={false}
      isSettling={false}
      {...overrides}
    />
  )
}

/** Every text the live region had, in order, without repeats of the same render. */
function watchRegion() {
  const region = document.querySelector("[aria-live]")
  const heard: string[] = []
  const observer = new MutationObserver(() => {
    const text = region?.textContent ?? ""
    if (text && heard.at(-1) !== text) heard.push(text)
  })
  if (region) {
    observer.observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    })
  }
  return { region, heard, stop: () => observer.disconnect() }
}

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("DeadlineNotice", () => {
  it("FR-033: says what happens when the time ends", () => {
    vi.useFakeTimers({ now: NOW })
    show()
    expect(
      screen.getByText(
        "If the USDC is not deposited in time, the order is cancelled."
      )
    ).toBeTruthy()
    expect(screen.queryByText("Time is almost up")).toBeNull()
  })

  it("FR-034, SC-007: one region, heard once at 5:00 and never every second", async () => {
    vi.useFakeTimers({ now: NOW })
    show()
    const { region, heard, stop } = watchRegion()
    expect(region?.textContent).toBe("")

    await tick(MINUTE - 1_000)
    expect(heard).toEqual([])
    await tick(1_000)
    expect(screen.getByText("Time is almost up")).toBeTruthy()
    await tick(5 * MINUTE + 5_000)
    stop()

    expect(document.querySelectorAll("[aria-live]")).toHaveLength(1)
    expect(heard).toEqual([
      "Time is almost up: less than 5 minutes left. If the USDC is not deposited in time, the order is cancelled.",
    ])
  })

  it("a reload inside the last 5 minutes is not announced again", async () => {
    vi.useFakeTimers({ now: NOW })
    show({ deadlineAt: at(4 * MINUTE) })
    const { region, heard, stop } = watchRegion()
    // Seen, not heard: the box is not a live region of its own.
    expect(screen.getByText("Time is almost up")).toBeTruthy()
    expect(region?.textContent).toBe("")

    await tick(5 * MINUTE)
    stop()
    expect(heard).toEqual([])
  })

  it("a new deadline can warn once more", async () => {
    vi.useFakeTimers({ now: NOW })
    const { rerender } = show({ deadlineAt: at(4 * MINUTE) })
    rerender(
      <DeadlineNotice
        state="IN_CUSTODY"
        role="seller"
        assetCode="USDC"
        deadlineAt={at(30 * MINUTE)}
        clockOffset={0}
        isHeld={false}
        isSettling={false}
      />
    )
    const { heard, stop } = watchRegion()
    await tick(26 * MINUTE)
    stop()
    expect(heard).toHaveLength(1)
    expect(heard[0]).toContain("If the buyer does not mark paid in time")
  })

  it("FR-042: the paying buyer hears the plain warning once and reads it in the top card", async () => {
    vi.useFakeTimers({ now: NOW })
    show({ state: "IN_CUSTODY", role: "buyer" })
    const { heard, stop } = watchRegion()
    await tick(MINUTE)
    stop()
    expect(heard).toEqual([
      'Time is almost up. If you already paid, press "I have paid" now. After the limit the USDC returns to the seller and you can no longer open a dispute.',
    ])
    // Seen at the top too (the payment area repeats it above I have paid), heard only once.
    expect(document.body.textContent).toContain(
      "Time is almost upIf you already paid, press I have paid now. After the limit the USDC returns to the seller and you can no longer open a dispute."
    )
    expect(document.body.textContent).not.toContain("If you do not mark paid")
  })

  it("uses the server's clock", () => {
    vi.useFakeTimers({ now: NOW })
    // The device is 2 minutes behind the server: 6 minutes here are 4 there.
    show({ clockOffset: 2 * MINUTE })
    expect(screen.getByText("Time is almost up")).toBeTruthy()
  })

  it.each([
    ["held", { isHeld: true }],
    ["being closed", { isSettling: true }],
    ["without a deadline", { deadlineAt: null }],
    ["in dispute", { state: "IN_DISPUTE" as const }],
  ])("says nothing on an order %s: no limit acts", (_, overrides) => {
    vi.useFakeTimers({ now: NOW })
    const { container } = show({ deadlineAt: at(MINUTE), ...overrides })
    expect(container.textContent).toBe("")
    expect(document.querySelector("[aria-live]")).toBeNull()
  })

  it("at zero leaves the end to the step's text", async () => {
    vi.useFakeTimers({ now: NOW })
    show({ deadlineAt: at(1_000) })
    await tick(1_000)
    expect(screen.queryByText(/If the USDC is not deposited/)).toBeNull()
    expect(screen.queryByText("Time is almost up")).toBeNull()
  })
})

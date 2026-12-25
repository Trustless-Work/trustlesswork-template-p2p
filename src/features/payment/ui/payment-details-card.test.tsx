// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { paymentDetailsSchema } from "../schemas/payment.schema"
import { paymentDetails } from "../testing/payment"
import { PaymentDetailsCard } from "./payment-details-card"
import { SellerWaiting } from "./seller-waiting"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const details = (overrides: Record<string, unknown> = {}) =>
  paymentDetailsSchema.parse(paymentDetails(overrides))

const writeText = vi.fn<(text: string) => Promise<void>>(async () => {})

describe("PaymentDetailsCard", () => {
  it("FR-005: shows the account, the exact amount and the reference, each with a copy button", () => {
    render(
      <PaymentDetailsCard details={details()} clockOffset={0} showsTimeLeft />
    )
    const text = document.body.textContent ?? ""
    for (const part of [
      "Pay by SEPA transfer",
      "Account holderAna Pérez",
      "IBANDE89370400440532013000",
      "Amount46.00 EUR",
      "Reference7A1B-C2D3",
    ]) {
      expect(text).toContain(part)
    }
    for (const label of ["Account holder", "IBAN", "Amount", "Reference"]) {
      expect(
        screen.getByRole("button", { name: `Copy: ${label}` })
      ).toBeTruthy()
    }
  })

  it("copies the value, the amount without the currency, and announces the result", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    render(
      <PaymentDetailsCard details={details()} clockOffset={0} showsTimeLeft />
    )

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy: Amount" }))
    })
    expect(writeText).toHaveBeenLastCalledWith("46.00")
    expect(
      screen.getAllByRole("status").map((node) => node.textContent)
    ).toContain("Copied")

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy: Reference" }))
    })
    expect(writeText).toHaveBeenLastCalledWith("7A1B-C2D3")

    writeText.mockRejectedValueOnce(new Error("denied"))
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy: IBAN" }))
    })
    expect(
      screen.getAllByRole("status").map((node) => node.textContent)
    ).toContain("Not copied")
  })

  it("counts down to the server's deadline with the server's clock, and stops at zero", async () => {
    vi.useFakeTimers({ now: new Date("2031-05-05T00:00:00.000Z") })
    // The server is 4 years behind this device: its deadline is 3 s away by its own clock.
    const offset =
      Date.parse("2026-12-23T10:00:00.000Z") -
      Date.parse("2031-05-05T00:00:00.000Z")
    render(
      <PaymentDetailsCard
        details={details({ paymentDeadlineAt: "2026-12-23T10:00:03.000Z" })}
        clockOffset={offset}
        showsTimeLeft
      />
    )
    expect(screen.getByRole("timer").textContent).toBe("00:03")
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    expect(screen.queryByRole("timer")).toBeNull()
    expect(screen.getByText("Time is up")).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(screen.getByText("Time is up")).toBeTruthy()
  })

  it("shows no countdown once the buyer cannot pay any more", () => {
    render(
      <PaymentDetailsCard
        details={details()}
        clockOffset={0}
        showsTimeLeft={false}
      />
    )
    expect(screen.queryByRole("timer")).toBeNull()
    expect(document.body.textContent).not.toContain("Time left")
  })
})

describe("SellerWaiting", () => {
  it("FR-004: shows the seller which of their accounts the buyer received", () => {
    render(<SellerWaiting details={details()} />)
    const text = document.body.textContent ?? ""
    expect(text).toContain("The buyer pays into your SEPA transfer account")
    expect(text).toContain("IBANDE89370400440532013000")
    expect(text).toContain("Amount46.00 EUR")
    expect(text).toContain("Reference7A1B-C2D3")
    expect(text).toContain("Nothing to do until then")
  })
})

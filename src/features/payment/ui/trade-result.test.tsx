// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { orderDetailResponse } from "@/features/orders/testing/orders"
import { createWrapper } from "@/hooks/testing/wallet"
import { http } from "@/lib/http"

import { tradeResult } from "../testing/payment"
import { RESULT_WAIT_MS, TradeResult } from "./trade-result"

const get = vi.spyOn(http, "get")

beforeEach(() => vi.resetAllMocks())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const serve = (...results: unknown[]) => {
  for (const result of results) {
    get.mockResolvedValueOnce(
      orderDetailResponse({ state: "COMPLETED", result })
    )
  }
}

const show = () =>
  render(<TradeResult orderId="o1" assetCode="USDC" />, {
    wrapper: createWrapper(),
  })
const text = () => document.body.textContent ?? ""

describe("TradeResult", () => {
  it("FR-030: gross, both fees with their percentages, net and a link per transaction", async () => {
    serve(tradeResult())
    show()
    await screen.findByText("Released from escrow")
    for (const part of [
      "Released from escrow50.00 USDC",
      "Trustless Work fee, 0.3 %0.15 USDC",
      "Platform fee, 1 %0.50 USDC",
      "The buyer received49.35 USDC",
    ]) {
      expect(text()).toContain(part)
    }
    expect(text()).not.toContain("Returned to the seller")
    const links = screen.getAllByRole("link")
    expect(links.map(({ textContent }) => textContent)).toEqual([
      expect.stringMatching(/^The deposit/),
      expect.stringMatching(/^The release/),
    ])
    expect(links[1]?.getAttribute("href")).toBe(
      `https://stellar.expert/explorer/testnet/tx/${"cd".repeat(32)}`
    )
  })

  it("shows exact decimals and an excess returned to the seller", async () => {
    serve(
      tradeResult({
        gross: "0.3000000",
        protocolFee: "0.1999999",
        platformFee: "0.0000000",
        net: "0.1000001",
        excessReturned: "2.4000001",
      })
    )
    show()
    await screen.findByText("Released from escrow")
    expect(text()).toContain("The buyer received0.1000001 USDC")
    expect(text()).toContain("Trustless Work fee, 0.3 %0.1999999 USDC")
    expect(text()).toContain(
      "Returned to the seller above the order2.4000001 USDC"
    )
  })

  it("shows no figure while the rows are missing or do not add up, and asks again", async () => {
    vi.useFakeTimers()
    const missing = tradeResult({
      gross: null,
      protocolFee: null,
      platformFee: null,
      net: null,
    })
    serve(missing, missing, tradeResult())
    show()
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(text()).toContain("The amounts are being recorded")
    expect(text()).toContain("Released from escrow— —")
    expect(text()).toContain("The buyer received— —")
    expect(text()).not.toMatch(/\d\.\d\d USDC/)

    await act(() => vi.advanceTimersByTimeAsync(RESULT_WAIT_MS + 100))
    expect(text()).toContain("The amounts are being recorded")
    await act(() => vi.advanceTimersByTimeAsync(RESULT_WAIT_MS + 100))
    expect(text()).toContain("The buyer received49.35 USDC")
    expect(text()).not.toContain("The amounts are being recorded")

    await act(() => vi.advanceTimersByTimeAsync(RESULT_WAIT_MS * 3))
    expect(get).toHaveBeenCalledTimes(3)
  })

  it("treats a completed order without a result as pending", async () => {
    serve(null)
    show()
    await screen.findByText("The amounts are being recorded")
    expect(screen.queryAllByRole("link")).toHaveLength(0)
  })
})

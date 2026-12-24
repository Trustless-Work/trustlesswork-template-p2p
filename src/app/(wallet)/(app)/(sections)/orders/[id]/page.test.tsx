// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { orderDetailResponse } from "@/features/orders/testing/orders"
import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import OrderPage from "./page"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

afterEach(cleanup)

it("FR-035: when Trustless Work fails, only the escrow panel says so", async () => {
  vi.spyOn(http, "get").mockImplementation(async (path) => {
    if (path === "/api/orders/o1/escrow") {
      throw new HttpError("Trustless Work could not be read.", {
        kind: "server",
        status: 503,
        code: "ESCROW_UNAVAILABLE",
      })
    }
    return orderDetailResponse({ state: "IN_CUSTODY", actions: [] })
  })

  render(
    await OrderPage({
      params: Promise.resolve({ id: "o1" }),
      searchParams: Promise.resolve({}),
    }),
    {
      wrapper: createWrapper(),
    }
  )

  const alert = await screen.findByRole("alert")
  expect(alert.textContent).toContain("We could not read the escrow")
  expect(screen.getAllByRole("alert")).toHaveLength(1)
  expect(screen.getByText("What comes next")).toBeTruthy()
  expect(screen.getByText("Conditions")).toBeTruthy()
  expect(screen.getByText("History")).toBeTruthy()
})

// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { evidenceList } from "@/features/evidence/testing/evidence"
import { orderDetailResponse } from "@/features/orders/testing/orders"
import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import OrderPage from "./page"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

afterEach(cleanup)

const showPage = async () =>
  render(
    await OrderPage({
      params: Promise.resolve({ id: "o1" }),
      searchParams: Promise.resolve({}),
    }),
    { wrapper: createWrapper() }
  )

it("FR-035: when Trustless Work fails, only the escrow panel says so", async () => {
  vi.spyOn(http, "get").mockImplementation(async (path) => {
    if (path === "/api/orders/o1/escrow") {
      throw new HttpError("Trustless Work could not be read.", {
        kind: "server",
        status: 503,
        code: "ESCROW_UNAVAILABLE",
      })
    }
    if (path === "/api/orders/o1/evidence") return evidenceList()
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

it("FR-028: when the evidence list fails, only the Evidence area says so", async () => {
  vi.spyOn(http, "get").mockImplementation(async (path) => {
    if (path === "/api/orders/o1/evidence") {
      throw new HttpError("x", { kind: "server", status: 500 })
    }
    if (path === "/api/orders/o1/escrow") return { exists: false }
    return orderDetailResponse({ state: "IN_CUSTODY", actions: [] })
  })

  await showPage()

  const alert = await screen.findByRole("alert")
  expect(alert.textContent).toContain("We could not read the evidence")
  expect(screen.getAllByRole("alert")).toHaveLength(1)
  expect(screen.getByText("What comes next")).toBeTruthy()
  expect(screen.getByText("Conditions")).toBeTruthy()
  expect(screen.getByText("History")).toBeTruthy()
})

// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import { evidenceItem, evidenceList } from "../testing/evidence"
import { EvidenceArea } from "./evidence-area"

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")

beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(cleanup)

const show = () =>
  render(<EvidenceArea orderId="o1" />, { wrapper: createWrapper() })

const DISPUTE = {
  context: "DISPUTE" as const,
  kinds: ["FILE", "BANK_REFERENCE", "NOTE"] as const,
  filesLeft: 4,
  textsLeft: { BANK_REFERENCE: 5, NOTE: 5 },
}

describe("EvidenceArea (FR-028)", () => {
  it("shows the uploader only when the server allows dispute evidence", async () => {
    get.mockResolvedValue(
      evidenceList({
        items: [evidenceItem()],
        canAdd: [{ ...DISPUTE, kinds: [...DISPUTE.kinds] }],
      })
    )
    show()

    expect(await screen.findByText("Add evidence")).toBeTruthy()
    expect(screen.getByText(/4 of 5 files left/)).toBeTruthy()
    expect(get).toHaveBeenCalledWith(
      "/api/orders/o1/evidence",
      expect.anything()
    )
  })

  it.each([
    [
      "the receipt context only",
      [
        {
          context: "PAYMENT_RECEIPT" as const,
          kinds: ["FILE" as const],
          filesLeft: 5,
          textsLeft: {},
        },
      ],
    ],
    ["nothing (the arbiter, or after the decision)", []],
  ])("hides it when the server allows %s", async (_, canAdd) => {
    get.mockResolvedValue(evidenceList({ items: [evidenceItem()], canAdd }))
    show()

    expect(await screen.findByText("receipt.png")).toBeTruthy()
    expect(screen.queryByText("Add evidence")).toBeNull()
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull()
  })

  it("says when there is no evidence yet", async () => {
    get.mockResolvedValue(evidenceList())
    show()

    expect(await screen.findByText("No evidence yet")).toBeTruthy()
  })

  it("offers a retry when the list cannot be read", async () => {
    get.mockRejectedValue(new HttpError("x", { kind: "server", status: 500 }))
    show()

    expect(
      await screen.findByText("We could not read the evidence")
    ).toBeTruthy()
  })

  it("after a refusal, shows what the server allows now", async () => {
    get.mockResolvedValueOnce(
      evidenceList({ canAdd: [{ ...DISPUTE, kinds: ["NOTE"] }] })
    )
    get.mockResolvedValue(evidenceList())
    post.mockRejectedValue(
      new HttpError("x", {
        kind: "conflict",
        status: 409,
        code: "ORDER_STATE_NOT_ALLOWED",
      })
    )
    show()
    fireEvent.change(await screen.findByRole("textbox", { name: "Note" }), {
      target: { value: "I paid" },
    })

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send note" }))
    })

    expect(await screen.findByText("This order changed")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Send note" })).toHaveProperty(
      "disabled",
      true
    )
    expect(get).toHaveBeenCalledOnce()

    fireEvent.click(
      screen.getByRole("button", { name: "Show what I can do now" })
    )

    await waitFor(() => expect(screen.queryByText("Add evidence")).toBeNull())
    expect(get).toHaveBeenCalledTimes(2)
  })
})

// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import { evidenceItem, evidenceList } from "../testing/evidence"
import { PaymentReceipts } from "./payment-receipts"

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")

beforeEach(() => vi.resetAllMocks())
afterEach(cleanup)

const show = () =>
  render(<PaymentReceipts orderId="o1" />, { wrapper: createWrapper() })

const RECEIPT = {
  context: "PAYMENT_RECEIPT" as const,
  kinds: ["FILE" as const, "BANK_REFERENCE" as const],
  filesLeft: 5,
  textsLeft: { BANK_REFERENCE: 5 },
}

describe("PaymentReceipts", () => {
  it("lists only the receipts, and offers the uploader when the server allows one", async () => {
    get.mockResolvedValue(
      evidenceList({
        items: [
          evidenceItem({ id: "r1", context: "PAYMENT_RECEIPT" }),
          evidenceItem({
            id: "d1",
            context: "DISPUTE",
            kind: "NOTE",
            text: "dispute note",
            file: null,
          }),
        ],
        canAdd: [RECEIPT],
      })
    )
    show()

    expect(
      await screen.findByText("Drop a file here or choose one")
    ).toBeTruthy()
    expect(document.body.textContent).toContain("receipt.png")
    expect(document.body.textContent).not.toContain("dispute note")
  })

  it("§5.10: its send button is not the primary one, and sending moves nothing else", async () => {
    get.mockResolvedValue(
      evidenceList({ canAdd: [{ ...RECEIPT, kinds: ["BANK_REFERENCE"] }] })
    )
    show()
    const send = await screen.findByRole("button", { name: "Send reference" })
    expect(send.className).not.toContain("bg-primary ")
    expect(send.className).toContain("border-border")
    expect(post).not.toHaveBeenCalled()
  })

  it("tells the seller when the buyer attached none", async () => {
    get.mockResolvedValue(evidenceList())
    show()
    expect(await screen.findByText("No receipt")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull()
  })

  it("says when the list cannot be read", async () => {
    get.mockRejectedValue(new HttpError("x", { kind: "server", status: 500 }))
    show()
    expect((await screen.findByRole("alert")).textContent).toContain(
      "We could not read the receipts"
    )
  })
})

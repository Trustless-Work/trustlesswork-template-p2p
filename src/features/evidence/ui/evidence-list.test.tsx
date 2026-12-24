// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { evidenceItem } from "../testing/evidence"
import { EvidenceList } from "./evidence-list"

afterEach(cleanup)

const HOSTILE = '<img src=x onerror="alert(1)">.png'

const items = [
  evidenceItem({ id: "e1", file: { ...evidenceItem().file!, name: HOSTILE } }),
  evidenceItem({
    id: "e2",
    kind: "NOTE",
    file: null,
    text: "<b>I paid</b> on Monday",
    author: { role: "seller", displayName: null, shortAddress: "GSEL…WXYZ" },
  }),
  evidenceItem({
    id: "e3",
    context: "PAYMENT_RECEIPT",
    file: {
      name: "bank.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      sha256: "cd".repeat(32),
    },
  }),
]

const show = () => render(<EvidenceList orderId="o1" items={items} />)

describe("EvidenceList (FR-017, FR-026)", () => {
  it("shows author, time, context, kind, type, size and hash", () => {
    show()
    const text = document.body.textContent ?? ""

    for (const part of [
      "Buyer · Ana ·",
      "Seller · GSEL…WXYZ ·",
      "· Dispute",
      "· Payment receipt",
      "Note",
      "PNG · 45 B · SHA-256 abababab…abababab",
      "PDF · 2 KB · SHA-256 cdcdcdcd…cdcdcdcd",
    ]) {
      expect(text).toContain(part)
    }
    expect(
      screen.getByRole("button", { name: "Copy: SHA-256 of bank.pdf" })
    ).toBeTruthy()
  })

  it("shows names and texts of the parties as text only", () => {
    show()

    expect(screen.getByText(HOSTILE)).toBeTruthy()
    expect(screen.getByText("<b>I paid</b> on Monday")).toBeTruthy()
    expect(document.querySelector("img, b")).toBeNull()
  })

  it("downloads a PDF from the API", () => {
    show()
    const link = screen.getByRole("link", { name: "Download bank.pdf" })

    expect(link.getAttribute("href")).toBe("/api/orders/o1/evidence/e3")
    expect(link.getAttribute("download")).toBe("bank.pdf")
  })

  it("opens an image in the viewer; Escape closes it and the focus returns", async () => {
    show()
    const view = screen.getByRole("button", { name: `View ${HOSTILE}` })
    view.focus()

    fireEvent.click(view)
    const dialog = await screen.findByRole("dialog")
    const image = dialog.querySelector("img")
    expect(image?.getAttribute("src")).toBe("/api/orders/o1/evidence/e1")
    expect(image?.getAttribute("alt")).toBe(HOSTILE)
    expect(dialog.textContent).toContain("SHA-256 " + "ab".repeat(32))
    expect(
      screen.getByRole("link", { name: "Download" }).getAttribute("download")
    ).toBe(HOSTILE)

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(view))
  })
})

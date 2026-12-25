// @vitest-environment happy-dom
import { createHash } from "node:crypto"

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { MAX_FILE_BYTES } from "@/domain/evidence"
import { createWrapper } from "@/hooks/testing/wallet"
import { http, HttpError } from "@/lib/http"

import {
  evidenceItem,
  evidenceList,
  PNG_BYTES,
  pngFile,
} from "../testing/evidence"
import { EvidenceUploader } from "./evidence-uploader"

/** One XMLHttpRequest at a time, answered by the test. */
class FakeXhr {
  static last: FakeXhr | null = null
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = {
    onprogress: null,
  }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  ontimeout: (() => void) | null = null
  onabort: (() => void) | null = null
  status = 0
  responseText = ""
  url = ""
  body: FormData | null = null
  open(_method: string, url: string) {
    this.url = url
  }
  setRequestHeader() {}
  abort() {}
  send(body: FormData) {
    this.body = body
    FakeXhr.last = this
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({
      lengthComputable: true,
      loaded,
      total,
    } as ProgressEvent)
  }
  answer(status: number, body: unknown) {
    this.status = status
    this.responseText = JSON.stringify(body)
    this.onload?.()
  }
}

const get = vi.spyOn(http, "get")
const post = vi.spyOn(http, "post")
const createUrl = vi.fn(() => "blob:preview-1")
const revokeUrl = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  createUrl.mockReturnValue("blob:preview-1")
  FakeXhr.last = null
  vi.stubGlobal("XMLHttpRequest", FakeXhr)
  URL.createObjectURL = createUrl
  URL.revokeObjectURL = revokeUrl
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ALL_KINDS = ["FILE", "BANK_REFERENCE", "NOTE"] as const

function show(
  props: Partial<React.ComponentProps<typeof EvidenceUploader>> = {}
) {
  const onSubmitted = vi.fn()
  render(
    <EvidenceUploader
      orderId="o1"
      context="DISPUTE"
      kinds={ALL_KINDS}
      filesLeft={5}
      textsLeft={{ BANK_REFERENCE: 5, NOTE: 5 }}
      onSubmitted={onSubmitted}
      {...props}
    />,
    { wrapper: createWrapper() }
  )
  return { onSubmitted }
}

const fileInput = () =>
  document.querySelector<HTMLInputElement>('input[type="file"]:not([capture])')!

async function choose(file: File) {
  fireEvent.change(fileInput(), { target: { files: [file] } })
  await screen.findByRole("button", { name: `Remove ${file.name}` })
}

const sendButton = () => screen.getByRole("button", { name: /^Send|Sending/ })
const liveText = () =>
  document.querySelector('[data-slot="uploader-status"]')?.textContent

async function startUpload(file = pngFile()) {
  await choose(file)
  fireEvent.click(sendButton())
  await waitFor(() => expect(FakeXhr.last).not.toBeNull())
  return FakeXhr.last!
}

describe("EvidenceUploader (FR-023 - FR-027)", () => {
  it("shows both warnings before anything is sent", () => {
    show()

    expect(screen.getByText("Evidence cannot be deleted")).toBeTruthy()
    expect(screen.getByText(/Cover account numbers/)).toBeTruthy()
    expect(sendButton()).toHaveProperty("disabled", true)
  })

  it.each([
    ["DISPUTE", ALL_KINDS, ["File", "Bank reference", "Note"]],
    ["PAYMENT_RECEIPT", ["FILE", "BANK_REFERENCE"], ["File", "Bank reference"]],
  ] as const)(
    "in %s offers the kinds the server gives",
    (context, kinds, labels) => {
      show({ context, kinds })

      const options = screen.getAllByRole("radio")
      expect(
        options.map((option) => option.closest("label")?.textContent)
      ).toEqual(labels)
    }
  )

  it("does not offer a file when none is left, and says why", () => {
    show({ filesLeft: 0, kinds: ["FILE"] })

    expect(
      screen.getByText("You already added the most evidence here")
    ).toBeTruthy()
    expect(screen.getByText("You already added 5 files here.")).toBeTruthy()
  })

  describe("text limit (OD-B18)", () => {
    it("says how many of the kind are left under the field", () => {
      show({ kinds: ["BANK_REFERENCE"], textsLeft: { BANK_REFERENCE: 2 } })

      expect(
        screen.getByText("0 / 120 · 2 of 5 bank references left")
      ).toBeTruthy()
    })

    it("does not offer a kind with none left, and says why; the others stay", () => {
      show({ textsLeft: { BANK_REFERENCE: 0, NOTE: 3 } })

      expect(screen.queryByRole("radio", { name: "Bank reference" })).toBeNull()
      expect(screen.getByRole("radio", { name: "Note" })).toBeTruthy()
      expect(
        screen.getByText("You already added 5 bank references to this order.")
      ).toBeTruthy()
    })

    it("with nothing left of any kind, offers nothing and says why for each", () => {
      show({ filesLeft: 0, textsLeft: { BANK_REFERENCE: 0, NOTE: 0 } })

      expect(
        screen.getByText("You already added the most evidence here")
      ).toBeTruthy()
      expect(
        screen.getByText(
          "You already added 5 files here. You already added 5 bank references to this order. You already added 5 notes to this order."
        )
      ).toBeTruthy()
      expect(screen.queryByRole("button", { name: /Send/ })).toBeNull()
    })

    it("a kind the server does not count is not offered", () => {
      show({ kinds: ["NOTE"], textsLeft: {} })

      expect(
        screen.getByText("You already added the most evidence here")
      ).toBeTruthy()
    })
  })

  it("every control has a name and is a real button or field", () => {
    show()

    for (const name of ["Choose a file", "Take photo"]) {
      const button = screen.getByRole("button", { name })
      expect(button.tagName).toBe("BUTTON")
    }
    expect(
      screen.getByRole("radiogroup", { name: "What you add" })
    ).toBeTruthy()
  })

  it("the buttons open the file chooser and the camera", () => {
    show()
    const [chooser, camera] =
      document.querySelectorAll<HTMLInputElement>('input[type="file"]')
    const opened = vi.fn()
    chooser!.click = opened
    camera!.click = opened

    fireEvent.click(screen.getByRole("button", { name: "Choose a file" }))
    fireEvent.click(screen.getByRole("button", { name: "Take photo" }))

    expect(opened).toHaveBeenCalledTimes(2)
    expect(camera!.getAttribute("capture")).toBe("environment")
    expect(chooser!.hasAttribute("capture")).toBe(false)
  })

  it("chooses a file: preview, name and size; removing it revokes the preview", async () => {
    show()
    await choose(pngFile("my receipt.png"))

    const preview = document.querySelector("img")
    expect(preview?.getAttribute("src")).toBe("blob:preview-1")
    expect(screen.getByText("my receipt.png")).toBeTruthy()
    expect(screen.getByText(`${PNG_BYTES.length} B`)).toBeTruthy()

    fireEvent.click(
      screen.getByRole("button", { name: "Remove my receipt.png" })
    )

    expect(revokeUrl).toHaveBeenCalledWith("blob:preview-1")
    expect(screen.getByText("Drop a file here or choose one")).toBeTruthy()
  })

  it("keeps the latest pick when an older check ends later", async () => {
    show()
    let finishSlow: (bytes: ArrayBuffer) => void = () => {}
    const slow = pngFile("slow.png")
    slow.arrayBuffer = () =>
      new Promise<ArrayBuffer>((resolve) => (finishSlow = resolve))

    fireEvent.change(fileInput(), { target: { files: [slow] } })
    await choose(pngFile("latest.png"))
    await act(async () => finishSlow(PNG_BYTES.slice().buffer))

    expect(screen.getByText("latest.png")).toBeTruthy()
    expect(screen.queryByText("slow.png")).toBeNull()
    expect(createUrl).toHaveBeenCalledOnce()
  })

  it("takes a dropped file", async () => {
    show()
    const zone = document.querySelector('[data-slot="drop-zone"]')!

    fireEvent.dragOver(zone)
    fireEvent.drop(zone, { dataTransfer: { files: [pngFile("dropped.png")] } })

    expect(await screen.findByText("dropped.png")).toBeTruthy()
  })

  it.each([
    [
      "too large",
      () => {
        const file = pngFile("big.png")
        Object.defineProperty(file, "size", { value: MAX_FILE_BYTES + 1 })
        return file
      },
      "The file is too large",
    ],
    [
      "a page named .png",
      () => new File(["<html><script>x</script>"], "page.png"),
      "This type of file is not accepted",
    ],
    [
      "a PNG named .pdf",
      () => new File([PNG_BYTES], "receipt.pdf"),
      "The file name does not match its content",
    ],
    [
      "a cut PNG",
      () => new File([PNG_BYTES.slice(0, -1)], "cut.png"),
      "The file is incomplete or damaged",
    ],
    ["an empty file", () => new File([], "empty.png"), "The file is empty"],
  ])("refuses %s before sending", async (_, make, title) => {
    show()
    const file = make()

    fireEvent.change(fileInput(), { target: { files: [file] } })

    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.getByRole("alert")).toBeTruthy()
    expect(sendButton()).toHaveProperty("disabled", true)
    expect(createUrl).not.toHaveBeenCalled()
  })

  it("shows and announces the progress; saved only after the 201", async () => {
    get.mockResolvedValue(evidenceList())
    const { onSubmitted } = show()
    const xhr = await startUpload()

    expect(xhr.url).toBe("/api/orders/o1/evidence?context=DISPUTE")
    expect((xhr.body?.get("file") as File).name).toBe("receipt.png")
    act(() => xhr.progress(50, 100))
    expect(
      screen
        .getByRole("progressbar", { name: "Upload progress" })
        .getAttribute("aria-valuenow")
    ).toBe("50")
    expect(liveText()).toBe("Uploading, 50 %")
    expect(onSubmitted).not.toHaveBeenCalled()
    expect(screen.getByText("receipt.png")).toBeTruthy()

    act(() => xhr.answer(201, evidenceItem({ id: "new-1" })))

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith("new-1"))
    expect(liveText()).toBe("File saved.")
    expect(screen.getByText("Drop a file here or choose one")).toBeTruthy()
  })

  it.each([
    [503, "STORAGE_UNAVAILABLE", "Files cannot be stored right now"],
    [413, "FILE_TOO_LARGE", "The file is too large"],
    [409, "EVIDENCE_LIMIT_REACHED", "You already added the most files"],
    [409, "TEXT_LIMIT_REACHED", "You already added the most of this kind"],
    [409, "ORDER_STATE_NOT_ALLOWED", "This order changed"],
    [403, "EVIDENCE_NOT_ALLOWED", "You cannot add this evidence"],
    [404, "ORDER_NOT_FOUND", "This order is not available"],
    [400, "VALIDATION_FAILED", "The server did not accept this text"],
    [400, "UPLOAD_INTERRUPTED", "The upload stopped"],
    [400, "FILE_MISSING", "No file was sent"],
    [415, "UNSUPPORTED_BODY", "The server did not accept this upload"],
    [415, "FILE_TYPE_NOT_ALLOWED", "This type of file is not accepted"],
    [415, "FILE_TYPE_MISMATCH", "The file name does not match its content"],
    [422, "FILE_EMPTY", "The file is empty"],
    [422, "FILE_INCOMPLETE", "The file is incomplete or damaged"],
    [401, "UNAUTHENTICATED", "Your session ended"],
  ])("answers %i %s in plain words", async (status, code, title) => {
    get.mockResolvedValue(evidenceList())
    const { onSubmitted } = show()
    const xhr = await startUpload()

    act(() => xhr.answer(status, { code, message: "planted server text" }))

    expect(await screen.findByText(title)).toBeTruthy()
    expect(document.body.textContent).not.toContain("planted")
    expect(onSubmitted).not.toHaveBeenCalled()
  })

  describe("a lost answer: the list is read before another try", () => {
    const sha256 = createHash("sha256").update(PNG_BYTES).digest("hex")

    it("finds the file saved after all", async () => {
      get.mockResolvedValue(
        evidenceList({
          items: [
            evidenceItem({
              id: "saved-1",
              file: { ...evidenceItem().file!, sha256 },
            }),
          ],
        })
      )
      const { onSubmitted } = show()
      const xhr = await startUpload()

      act(() => xhr.onerror?.())

      await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith("saved-1"))
      expect(screen.queryByRole("alert")).toBeNull()
    })

    it("offers a new try only after the list shows it is not there", async () => {
      get.mockResolvedValue(evidenceList())
      const { onSubmitted } = show()
      const xhr = await startUpload()

      act(() => xhr.onerror?.())

      expect(
        await screen.findByText("We could not confirm it was saved")
      ).toBeTruthy()
      expect(get).toHaveBeenCalledOnce()
      expect(sendButton()).toHaveProperty("disabled", false)
      expect(onSubmitted).not.toHaveBeenCalled()
    })

    it("blocks a new try while the list cannot be read", async () => {
      get.mockRejectedValue(
        new HttpError("x", { kind: "network", status: null })
      )
      show()
      const xhr = await startUpload()

      act(() => xhr.onerror?.())

      const checkAgain = await screen.findByRole("button", {
        name: "Read the list again",
      })
      expect(sendButton()).toHaveProperty("disabled", true)

      get.mockResolvedValue(evidenceList())
      fireEvent.click(checkAgain)
      await waitFor(() =>
        expect(sendButton()).toHaveProperty("disabled", false)
      )
    })
  })

  describe("while it is not known whether it was saved", () => {
    const readAgain = () =>
      screen.getByRole("button", {
        name: /Read the list again|Reading the list/,
      })

    async function lostAndUnreadable() {
      get.mockRejectedValue(
        new HttpError("x", { kind: "network", status: null })
      )
      show()
      const xhr = await startUpload()
      act(() => xhr.onerror?.())
      await screen.findByRole("button", { name: "Read the list again" })
    }

    it("changing the kind and back does not allow a new try", async () => {
      await lostAndUnreadable()

      fireEvent.click(screen.getByRole("radio", { name: "Note" }))
      expect(readAgain()).toBeTruthy()
      fireEvent.click(screen.getByRole("radio", { name: "File" }))

      expect(readAgain()).toBeTruthy()
      expect(sendButton()).toHaveProperty("disabled", true)
    })

    it("removing the file does not leave it", async () => {
      await lostAndUnreadable()

      fireEvent.click(
        screen.getByRole("button", { name: "Remove receipt.png" })
      )

      expect(readAgain()).toBeTruthy()
      expect(sendButton()).toHaveProperty("disabled", true)
    })

    it("picking the same file again does not allow a new try", async () => {
      await lostAndUnreadable()
      fireEvent.click(
        screen.getByRole("button", { name: "Remove receipt.png" })
      )

      await choose(pngFile())

      expect(readAgain()).toBeTruthy()
      expect(sendButton()).toHaveProperty("disabled", true)
    })

    it("shows that the list is being read, and only its answer ends it", async () => {
      await lostAndUnreadable()
      let answer: (list: ReturnType<typeof evidenceList>) => void = () => {}
      get.mockImplementation(() => new Promise((resolve) => (answer = resolve)))

      fireEvent.click(readAgain())

      expect(
        screen.getByRole("button", { name: "Reading the list…" })
      ).toHaveProperty("disabled", true)
      expect(liveText()).toBe("Reading the list…")
      await act(async () => answer(evidenceList()))
      expect(
        await screen.findByText("We could not confirm it was saved")
      ).toBeTruthy()
      expect(sendButton()).toHaveProperty("disabled", false)
    })
  })

  describe("texts", () => {
    it("sends a bank reference as plain text, with its label and limit", async () => {
      post.mockResolvedValue(
        evidenceItem({
          id: "t1",
          kind: "BANK_REFERENCE",
          file: null,
          text: "TRX-1",
        })
      )
      get.mockResolvedValue(evidenceList())
      const { onSubmitted } = show()
      fireEvent.click(screen.getByRole("radio", { name: "Bank reference" }))

      const field = screen.getByRole("textbox", { name: "Bank reference" })
      expect(field.getAttribute("placeholder")).toMatch(/^e\.g\./)
      fireEvent.change(field, { target: { value: "  TRX-1 " } })
      expect(
        screen.getByText("5 / 120 · 5 of 5 bank references left")
      ).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: "Send reference" }))

      await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith("t1"))
      expect(post).toHaveBeenCalledWith(
        "/api/orders/o1/evidence?context=DISPUTE",
        {
          kind: "BANK_REFERENCE",
          text: "TRX-1",
        }
      )
    })

    it("refuses a note that is too long before sending", () => {
      show()
      fireEvent.click(screen.getByRole("radio", { name: "Note" }))

      fireEvent.change(screen.getByRole("textbox", { name: "Note" }), {
        target: { value: "x".repeat(1001) },
      })

      expect(
        screen.getByText(
          /1001 \/ 1000 · 5 of 5 notes left · Use 1 to 1000 characters/
        )
      ).toBeTruthy()
      expect(
        screen
          .getByRole("textbox", { name: "Note" })
          .getAttribute("aria-invalid")
      ).toBe("true")
      expect(screen.getByRole("button", { name: "Send note" })).toHaveProperty(
        "disabled",
        true
      )
    })
  })
})

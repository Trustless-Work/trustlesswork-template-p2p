import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

import {
  cleanFileName,
  detectFileType,
  EVIDENCE_CONTEXTS,
  type EvidenceReader,
  filesLeft,
  textsLeft,
  findFileProblem,
  findSubmitProblem,
  kindsFor,
  MAX_FILE_NAME_LENGTH,
} from "./evidence"
import { ORDER_STATES } from "./order"

// Fixtures are built here byte by byte, so each one shows the structure it tests.

const bytes = (...parts: (number[] | string | Uint8Array)[]): Uint8Array => {
  const arrays = parts.map((part) =>
    typeof part === "string"
      ? new TextEncoder().encode(part)
      : Uint8Array.from(part)
  )
  const result = new Uint8Array(arrays.reduce((sum, a) => sum + a.length, 0))
  let at = 0
  for (const array of arrays) {
    result.set(array, at)
    at += array.length
  }
  return result
}

/** A marker segment: FF, marker, 2-byte length that counts itself, payload. */
const segment = (marker: number, payload: Uint8Array | number[]) => {
  const length = payload.length + 2
  return bytes(
    [0xff, marker, length >> 8, length & 0xff],
    Uint8Array.from(payload)
  )
}

const SOI = [0xff, 0xd8]
const EOI = [0xff, 0xd9]
const DQT = segment(0xdb, new Array<number>(65).fill(1))
const SOF0 = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0])
const DHT = segment(0xc4, new Array<number>(20).fill(0))
const SOS = segment(0xda, [1, 1, 0, 0, 0x3f, 0])
/** Entropy-coded data with a stuffed FF 00 and a restart marker. */
const SCAN = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a]

/** A tiny JPEG inside APP1, as cameras store the EXIF thumbnail. */
const THUMBNAIL = bytes(SOI, DQT, SOF0, SOS, SCAN, EOI)
const APP1 = segment(
  0xe1,
  bytes("Exif\0\0", THUMBNAIL, new Array<number>(40).fill(7))
)

const jpeg = (...middle: (number[] | Uint8Array)[]) =>
  bytes(SOI, APP1, DQT, SOF0, DHT, ...middle)
const JPEG = jpeg(SOS, SCAN, EOI)

const PNG = bytes(
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  [0, 0, 0, 13],
  "IHDR",
  new Array<number>(17).fill(0),
  [0, 0, 0, 0],
  "IEND",
  [0xae, 0x42, 0x60, 0x82]
)

const webp = (body: Uint8Array, declaredExtra = 0) => {
  const size = 4 + body.length + declaredExtra
  return bytes(
    "RIFF",
    [size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24],
    "WEBP",
    body
  )
}
const WEBP = webp(bytes("VP8 ", [4, 0, 0, 0], [1, 2, 3, 4]))

const PDF = bytes("%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n")

const half = (file: Uint8Array) => file.slice(0, Math.floor(file.length / 2))

describe("detectFileType", () => {
  it.each([
    ["JPEG", JPEG, "image/jpeg"],
    ["PNG", PNG, "image/png"],
    ["WebP", WEBP, "image/webp"],
    ["PDF", PDF, "application/pdf"],
  ] as const)("knows a %s by its content", (_, file, type) => {
    expect(detectFileType(file)).toBe(type)
  })

  it.each([
    ["an executable", bytes("MZ", new Array<number>(64).fill(0))],
    ["HTML", bytes("<!doctype html><script>alert(1)</script>")],
    ["SVG", bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ["a RIFF that is not WebP", bytes("RIFF", [4, 0, 0, 0], "WAVE")],
    ["nothing", new Uint8Array()],
  ])("refuses %s", (_, file) => {
    expect(detectFileType(file)).toBeNull()
  })
})

describe("findFileProblem (FR-004–FR-006)", () => {
  it.each([
    ["receipt.jpg", JPEG, "image/jpeg"],
    ["receipt.JPEG", JPEG, "image/jpg"],
    ["scan.png", PNG, "image/png"],
    ["photo.webp", WEBP, ""],
    ["statement.pdf", PDF, "application/octet-stream"],
    ["no extension", PDF, ""],
    ["IMG.2024.12", PNG, ""],
  ])("accepts %s", (name, file, declared) => {
    expect(findFileProblem(file, name, declared)).toBeNull()
  })

  it("refuses an empty file", () => {
    expect(
      findFileProblem(new Uint8Array(), "receipt.pdf", "application/pdf")
    ).toBe("FILE_EMPTY")
  })

  it.each([
    [
      "a renamed executable",
      bytes("MZ", new Array<number>(64).fill(0)),
      "photo.jpg",
      "image/jpeg",
    ],
    [
      "HTML named .png",
      bytes("<html><script>alert(1)</script></html>"),
      "receipt.png",
      "image/png",
    ],
    [
      "an SVG",
      bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      "receipt.svg",
      "image/svg+xml",
    ],
  ])("refuses %s", (_, file, name, declared) => {
    expect(findFileProblem(file, name, declared)).toBe("FILE_TYPE_NOT_ALLOWED")
  })

  it.each([
    ["a PNG named .pdf", PNG, "receipt.pdf", ""],
    ["a JPEG declared as PNG", JPEG, "receipt", "image/png"],
    ["a JPEG named .exe", JPEG, "photo.exe", ""],
    [
      "an extension hidden behind an invisible character",
      JPEG,
      "photo.exe\u200b",
      "",
    ],
    [
      "an extension hidden behind a direction mark",
      JPEG,
      "photo.exe\u202c",
      "",
    ],
  ])("refuses %s as a mismatch", (_, file, name, declared) => {
    expect(findFileProblem(file, name, declared)).toBe("FILE_TYPE_MISMATCH")
  })

  it.each([
    ["JPEG", JPEG, "a.jpg"],
    ["PNG", PNG, "a.png"],
    ["WebP", WEBP, "a.webp"],
    ["PDF", PDF, "a.pdf"],
  ])("refuses a %s cut in half", (_, file, name) => {
    expect(findFileProblem(half(file), name, "")).toBe("FILE_INCOMPLETE")
  })

  it.each([
    ["the last byte of a PNG", PNG.slice(0, -1), "a.png"],
    ["a WebP longer than it says", bytes(WEBP, [0]), "a.webp"],
    [
      "a WebP that says it is longer",
      webp(bytes("VP8 ", [1, 2, 3, 4]), 10),
      "a.webp",
    ],
    [
      "a PDF whose end is more than 1024 bytes before the end",
      bytes(PDF, new Array<number>(1100).fill(0x20)),
      "a.pdf",
    ],
  ])("refuses %s", (_, file, name) => {
    expect(findFileProblem(file, name, "")).toBe("FILE_INCOMPLETE")
  })

  describe("JPEG completeness (segment walk)", () => {
    const problem = (file: Uint8Array) =>
      findFileProblem(file, "photo.jpg", "image/jpeg")

    it("accepts a trailer after the end of image, as phone cameras write", () => {
      expect(
        problem(bytes(JPEG, "SEFT", new Array<number>(300).fill(0xff), EOI))
      ).toBeNull()
    })

    it("accepts a motion-photo video after the end of image", () => {
      const mp4 = bytes(
        [0, 0, 0, 24],
        "ftypmp42",
        new Array<number>(5000).fill(0xab)
      )
      expect(problem(bytes(JPEG, mp4))).toBeNull()
    })

    it("refuses a file cut right after the end marker of its thumbnail", () => {
      const thumbnailEnd = 2 + 4 + 6 + THUMBNAIL.length
      const cut = JPEG.slice(0, thumbnailEnd)

      expect(cut.slice(-2)).toEqual(Uint8Array.from(EOI))
      expect(problem(cut)).toBe("FILE_INCOMPLETE")
    })

    it("accepts a progressive JPEG with two scans and a table between them", () => {
      expect(problem(jpeg(SOS, SCAN, DHT, SOS, SCAN, EOI))).toBeNull()
    })

    it("accepts stuffed bytes, restart markers and fill bytes in the scan", () => {
      expect(
        problem(
          jpeg(SOS, [1, 0xff, 0x00, 0xff, 0xd7, 2, 0xff, 0xff, 0xff], EOI)
        )
      ).toBeNull()
    })

    it.each([
      ["an end before any scan", bytes(SOI, DQT, EOI)],
      ["a scan that never ends", jpeg(SOS, SCAN)],
      [
        "a segment longer than the file",
        bytes(SOI, [0xff, 0xe1, 0xff, 0xff], [1, 2, 3]),
      ],
      ["a segment length below 2", bytes(SOI, [0xff, 0xe1, 0x00, 0x01], EOI)],
      ["a byte that is not a marker", bytes(SOI, DQT, [0x00, 0x00], EOI)],
      ["a second start of image", bytes(SOI, SOI, EOI)],
      ["only fill bytes", bytes(SOI, new Array<number>(10).fill(0xff))],
      ["a length cut in half", bytes(SOI, [0xff, 0xe1, 0x00])],
    ])("refuses %s", (_, file) => {
      expect(problem(file)).toBe("FILE_INCOMPLETE")
    })

    it("stays linear on 4 MiB of hostile input", () => {
      const size = 4 * 1024 * 1024
      const hostile = [
        // Only FF: every byte is a fill byte.
        bytes(SOI, new Uint8Array(size).fill(0xff)),
        // Thousands of tiny segments.
        bytes(
          SOI,
          Uint8Array.from(
            { length: size },
            (_, i) => [0xff, 0xfe, 0x00, 0x02][i % 4]
          )
        ),
        // One scan full of stuffed bytes and restarts, never ending.
        bytes(
          SOI,
          SOS,
          Uint8Array.from({ length: size }, (_, i) =>
            i % 2 === 0 ? 0xff : i % 4 === 1 ? 0x00 : 0xd3
          )
        ),
      ]
      const started = performance.now()
      for (const file of hostile) expect(problem(file)).toBe("FILE_INCOMPLETE")

      expect(performance.now() - started).toBeLessThan(1000)
    })
  })
})

describe("cleanFileName (FR-009)", () => {
  it.each([
    ["receipt.pdf", "application/pdf", "receipt.pdf"],
    ["../../etc/passwd.pdf", "application/pdf", "passwd.pdf"],
    ["C:\\Users\\ana\\scan.PNG", "image/png", "scan.png"],
    ["re\u202Egnp.pdf", "application/pdf", "regnp.pdf"],
    ["a\u0000b\u0007c\u200Bd\u2066e.jpg", "image/jpeg", "abcde.jpg"],
    ["  bank \n\t  receipt  .webp", "image/webp", "bank receipt.webp"],
    ["noextension", "image/jpeg", "noextension.jpg"],
    ["IMG.2024.12", "image/png", "IMG.2024.12.png"],
    ["...", "application/pdf", "file.pdf"],
    [".pdf", "application/pdf", "file.pdf"],
    ["", "image/png", "file.png"],
    ["Cafe\u0301.pdf", "application/pdf", "Café.pdf"],
  ] as const)("cleans %j", (name, type, expected) => {
    expect(cleanFileName(name, type)).toBe(expected)
  })

  it("shortens a long name to 120 characters and keeps the extension", () => {
    const cleaned = cleanFileName(`${"a".repeat(300)}.jpeg`, "image/jpeg")

    expect([...cleaned]).toHaveLength(MAX_FILE_NAME_LENGTH)
    expect(cleaned.endsWith("a.jpeg")).toBe(true)
  })

  it("never splits a character or a flag when it shortens", () => {
    const flag = "\u{1F1E6}\u{1F1F7}" // one grapheme, 2 characters, 8 bytes
    const cleaned = cleanFileName(
      `${"ñ".repeat(115)}${flag.repeat(10)}.pdf`,
      "application/pdf"
    )

    // 116 characters for the base: 115 ñ, and the next flag would need 117.
    expect(cleaned).toBe(`${"ñ".repeat(115)}.pdf`)
    expect(
      cleanFileName(
        `${"ñ".repeat(100)}${flag.repeat(10)}.pdf`,
        "application/pdf"
      )
    ).toBe(`${"ñ".repeat(100)}${flag.repeat(8)}.pdf`)
  })
})

it("uses nothing that the browser lacks, so the uploader can reuse it (#66)", () => {
  const source = readFileSync(new URL("./evidence.ts", import.meta.url), "utf8")

  expect(source).not.toMatch(/\bBuffer\b|from "node:|require\(|process\./)
})

describe("findSubmitProblem (FR-010, FR-011)", () => {
  const READERS: readonly EvidenceReader[] = ["buyer", "seller", "arbiter"]
  /** The only cases that may submit: B-5 (OD-B14), B-8 and S-7 (OD-B07, BR-15). */
  const ALLOWED = new Set([
    "PAYMENT_RECEIPT buyer IN_CUSTODY open",
    "PAYMENT_RECEIPT buyer IN_CUSTODY none",
    "DISPUTE buyer IN_DISPUTE open",
    "DISPUTE seller IN_DISPUTE open",
  ])
  const cases = EVIDENCE_CONTEXTS.flatMap((context) =>
    READERS.flatMap((reader) =>
      ORDER_STATES.flatMap((state) =>
        (["open", "none"] as const).map((dispute) => ({
          context,
          reader,
          state,
          dispute,
        }))
      )
    )
  )

  it.each(cases)(
    "$context by the $reader in $state, dispute $dispute",
    ({ context, reader, state, dispute }) => {
      const problem = findSubmitProblem({
        context,
        reader,
        state,
        disputeOpen: dispute === "open",
      })
      const key = `${context} ${reader} ${state} ${dispute}`

      if (ALLOWED.has(key)) expect(problem).toBeNull()
      else if (
        reader === "arbiter" ||
        (context === "PAYMENT_RECEIPT" && reader === "seller")
      )
        expect(problem).toBe("EVIDENCE_NOT_ALLOWED")
      else expect(problem).toBe("ORDER_STATE_NOT_ALLOWED")
    }
  )

  it("accepts the kinds of each context", () => {
    expect(kindsFor("PAYMENT_RECEIPT")).toEqual(["FILE", "BANK_REFERENCE"])
    expect(kindsFor("DISPUTE")).toEqual(["FILE", "BANK_REFERENCE", "NOTE"])
  })

  it.each([
    [0, 5],
    [4, 1],
    [5, 0],
    [7, 0],
  ])("after %i files, %i are left", (submitted, left) => {
    expect(filesLeft(submitted)).toBe(left)
  })

  it.each([
    [0, 5],
    [4, 1],
    [5, 0],
    // Rows stored before OD-B18 stay: above the limit, none is left and nothing goes negative.
    [8, 0],
  ])("after %i texts of a kind, %i are left (OD-B18)", (submitted, left) => {
    expect(textsLeft(submitted)).toBe(left)
  })
})

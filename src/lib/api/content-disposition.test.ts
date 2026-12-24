import { describe, expect, it } from "vitest"

import { contentDisposition } from "./content-disposition"

describe("contentDisposition", () => {
  it("keeps a plain name", () => {
    expect(contentDisposition("inline", "receipt.png")).toBe(
      `inline; filename="receipt.png"; filename*=UTF-8''receipt.png`
    )
  })

  it("encodes a non-ASCII name and gives an ASCII fallback", () => {
    expect(contentDisposition("attachment", "recibo ñandú €.pdf")).toBe(
      `attachment; filename="recibo _and_ _.pdf"; filename*=UTF-8''recibo%20%C3%B1and%C3%BA%20%E2%82%AC.pdf`
    )
  })

  it.each([
    ['a".pdf; filename="evil.html', "quote"],
    ["a\\.pdf", "backslash"],
    ["a\r\nSet-Cookie: x=1.pdf", "line break"],
    ["a\u0000\u007f.pdf", "control"],
    ["a'(x)*.pdf", "characters RFC 5987 reserves"],
  ])("cannot be broken by %j (%s)", (name) => {
    const header = contentDisposition("attachment", name)
    const [, ascii, encoded] =
      /^attachment; filename="([^"]*)"; filename\*=UTF-8''(\S+)$/.exec(
        header
      ) ?? []

    expect(header).not.toMatch(/[\r\n\u0000-\u001f\u007f]/)
    expect(ascii).toBeDefined()
    expect(encoded).toMatch(/^[A-Za-z0-9%._~!-]+$/)
    expect(decodeURIComponent(encoded ?? "")).toBe(name)
  })
})

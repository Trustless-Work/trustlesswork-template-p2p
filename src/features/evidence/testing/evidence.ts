import type {
  EvidenceItem,
  EvidenceList,
} from "../schemas/evidence-response.schema"

/** A complete PNG: the browser checks accept it. */
export const PNG_BYTES = new Uint8Array([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  ...new TextEncoder().encode("IHDR"),
  ...new Array<number>(17).fill(0),
  0,
  0,
  0,
  0,
  ...new TextEncoder().encode("IEND"),
  0xae,
  0x42,
  0x60,
  0x82,
])

export const pngFile = (name = "receipt.png") =>
  new File([PNG_BYTES], name, { type: "image/png" })

export function evidenceItem(
  overrides: Partial<EvidenceItem> = {}
): EvidenceItem {
  return {
    id: "019b0000-0000-7000-8000-000000000001",
    context: "DISPUTE",
    kind: "FILE",
    author: { role: "buyer", displayName: "Ana", shortAddress: "GBUY…WXYZ" },
    createdAt: "2026-12-24T10:00:00.000Z",
    text: null,
    file: {
      name: "receipt.png",
      mimeType: "image/png",
      sizeBytes: PNG_BYTES.length,
      sha256: "ab".repeat(32),
    },
    ...overrides,
  }
}

export function evidenceList(
  overrides: Partial<EvidenceList> = {}
): EvidenceList {
  return { items: [], canAdd: [], ...overrides }
}

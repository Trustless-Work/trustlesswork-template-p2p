/** Anything a quoted ASCII `filename` cannot carry as is: controls, non-ASCII, quote, backslash. */
const NOT_SAFE_ASCII = /[^\x20-\x21\x23-\x5b\x5d-\x7e]/g

/**
 * `inline` or `attachment` with the name twice (RFC 6266): an ASCII fallback, and the exact name
 * percent-encoded in `filename*`. No input can end the quoted string or add a header line.
 */
export function contentDisposition(
  type: "inline" | "attachment",
  name: string
): string {
  const ascii = name.replace(NOT_SAFE_ASCII, "_")
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

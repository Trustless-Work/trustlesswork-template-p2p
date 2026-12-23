const REDACTED = "[REDACTED]"
const TRUNCATED = "[TRUNCATED]"
const MAX_DEPTH = 6

const SENSITIVE_WORDS = [
  "secret",
  "password",
  "passphrase",
  "credentials?",
  "tokens?",
  "authorization",
  "cookies?",
  "signature",
  "api_key",
  "private_key",
  "encryption_key",
  "database_url",
  "xdr",
  "ciphertext",
  "payment_details",
  "bank",
  "iban",
  "account_number",
  "notes?",
  "message",
  "chat",
  "body",
  "text",
  "evidence",
  "file_name",
  "email",
  "phone",
]
const SENSITIVE_KEY = new RegExp(`(^|_)(${SENSITIVE_WORDS.join("|")})(_|$)`)
/** `evidenceId` points at a record; it is not its content. */
const REFERENCE_KEY = /_ids?$/

const SENSITIVE_VALUES = [
  // Stellar secret key
  /\bS[A-Z2-7]{55}\b/g,
  // Trustless Work webhook secret
  /\bwhsec_\S+/g,
  /\bBearer\s+\S+/gi,
  // JSON Web Token
  /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g,
  // User and password inside a URL
  /(?<=:\/\/)[^\s/@]+(?=@)/g,
  // Transaction envelope (XDR in base64)
  /[A-Za-z0-9+/]{100,}={0,2}/g,
]

function toSnakeCase(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toLowerCase()
}

function isSensitiveKey(key: string): boolean {
  const name = toSnakeCase(key)
  return SENSITIVE_KEY.test(name) && !REFERENCE_KEY.test(name)
}

function redactText(text: string): string {
  return SENSITIVE_VALUES.reduce(
    (result, pattern) => result.replace(pattern, REDACTED),
    text
  )
}

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** A JSON copy without secrets, transaction envelopes or personal content. */
export function redact(value: unknown, depth = 0): JsonValue {
  if (typeof value === "string") return redactText(value)
  if (typeof value === "boolean" || value === null) return value
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value)
  }
  if (typeof value === "bigint") return value.toString()
  if (typeof value !== "object") return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  if (depth >= MAX_DEPTH) return TRUNCATED
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1))

  return redactRecord(value, depth)
}

export function redactRecord(
  record: object,
  depth = 0
): Record<string, JsonValue> {
  return Object.fromEntries(
    Object.entries(record)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        key,
        isSensitiveKey(key) ? REDACTED : redact(value, depth + 1),
      ])
  )
}

import { describe, expect, it } from "vitest"

import { redact } from "./redact"

const STELLAR_SECRET = `S${"A".repeat(55)}`
const XDR = `${"AAAAAgAAAAB+/x".repeat(10)}==`

describe("redact", () => {
  it.each([
    "secret",
    "TRUSTLESS_WORK_API_KEY",
    "PLATFORM_WALLET_SECRET_KEY",
    "Authorization",
    "set-cookie",
    "sessionToken",
    "unsignedXdr",
    "signedXDR",
    "paymentDetailsCiphertext",
    "bankReference",
    "note",
    "chatMessage",
    "requestBody",
    "evidenceText",
    "DATABASE_URL",
  ])("hides the value of %s", (key) => {
    expect(redact({ nested: [{ [key]: "planted" }] })).toEqual({
      nested: [{ [key]: "[REDACTED]" }],
    })
  })

  it("keeps what tracing needs", () => {
    const fields = {
      requestId: "3f1c",
      orderId: "0198",
      contractId: `C${"A".repeat(55)}`,
      signerAddress: `G${"A".repeat(55)}`,
      txHash: "ab".repeat(32),
      evidenceId: "0199",
      paymentMethodCode: "SEPA",
      context: "DISPUTE",
    }

    expect(redact(fields)).toEqual(fields)
  })

  it.each([
    ["a Stellar secret key", STELLAR_SECRET],
    ["a transaction envelope", XDR],
    ["a webhook secret", "whsec_abc123"],
    ["a bearer token", "Bearer abc.def"],
    ["a JWT", "eyJhbGciOi.eyJzdWIiOi.c2ln"],
    ["the credentials of a URL", "p2p:hunter2"],
  ])("hides %s under an innocent name", (_name, value) => {
    const text =
      value === "p2p:hunter2" ? `postgresql://${value}@db/p2p` : value

    expect(JSON.stringify(redact({ detail: `x ${text} y` }))).not.toContain(
      value
    )
  })

  it("survives circular, deep and unusual values", () => {
    const circular: Record<string, unknown> = {
      ledger: BigInt(5),
      at: new Date(0),
      bad: new Date(Number.NaN),
      ratio: Number.NaN,
      skipped: undefined,
    }
    circular.self = circular

    const result = redact(circular)

    expect(result).toMatchObject({
      ledger: "5",
      at: "1970-01-01T00:00:00.000Z",
      bad: null,
      ratio: "NaN",
    })
    expect(JSON.stringify(result)).toContain("[TRUNCATED]")
    expect(result).not.toHaveProperty("skipped")
  })
})

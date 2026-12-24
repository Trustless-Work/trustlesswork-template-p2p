import { randomBytes } from "node:crypto"

import { describe, expect, it } from "vitest"

import {
  sign,
  type SignedDelivery,
  TOLERANCE_SECONDS,
  verifySignature,
} from "./standard-webhooks"

// Published Standard Webhooks test vector (research.md §1): pins the verifier to the standard,
// not to our own signer.
const VECTOR = {
  secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
  id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  timestamp: "1614265330",
  body: new TextEncoder().encode('{"test": 2432232314}'),
  signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
}

const NOW = 1_800_000_000
const SECRET = `whsec_${randomBytes(24).toString("base64")}`
const OTHER_SECRET = `whsec_${randomBytes(32).toString("base64")}`
const BODY = new TextEncoder().encode(
  '{"id":"evt_1","type":"escrow.deposited"}'
)

function v1(secret: string, id: string, timestamp: string, body: Uint8Array) {
  return `v1,${sign(secret, id, timestamp, body).toString("base64")}`
}

function delivery(overrides: Partial<SignedDelivery> = {}): SignedDelivery {
  const timestamp = String(NOW)
  return {
    secret: SECRET,
    id: "evt_1",
    timestamp,
    signatures: v1(SECRET, "evt_1", timestamp, BODY),
    body: BODY,
    nowSeconds: NOW,
    ...overrides,
  }
}

describe("verifySignature", () => {
  it("accepts the published Standard Webhooks vector", () => {
    expect(
      verifySignature({
        ...VECTOR,
        signatures: VECTOR.signature,
        nowSeconds: Number(VECTOR.timestamp),
      })
    ).toBe(true)
  })

  it("accepts a delivery signed with the secret", () => {
    expect(verifySignature(delivery())).toBe(true)
  })

  it("accepts any matching item during a rotation, in either position", () => {
    const timestamp = String(NOW)
    const ours = v1(SECRET, "evt_1", timestamp, BODY)
    const theirs = v1(OTHER_SECRET, "evt_1", timestamp, BODY)

    expect(verifySignature(delivery({ signatures: `${theirs} ${ours}` }))).toBe(
      true
    )
    expect(verifySignature(delivery({ signatures: `${ours} ${theirs}` }))).toBe(
      true
    )
  })

  it("refuses a delivery signed with another secret", () => {
    const signatures = v1(OTHER_SECRET, "evt_1", String(NOW), BODY)

    expect(verifySignature(delivery({ signatures }))).toBe(false)
  })

  it.each([
    [
      "body",
      {
        body: new TextEncoder().encode(
          '{"id":"evt_1","type":"escrow.released"}'
        ),
      },
    ],
    ["id", { id: "evt_2" }],
    ["timestamp", { timestamp: String(NOW + 1) }],
  ])("refuses an altered %s", (_part, change) => {
    expect(verifySignature(delivery(change))).toBe(false)
  })

  it.each([TOLERANCE_SECONDS, -TOLERANCE_SECONDS])(
    "accepts a timestamp %i s away",
    (offset) => {
      const timestamp = String(NOW + offset)
      const signatures = v1(SECRET, "evt_1", timestamp, BODY)

      expect(verifySignature(delivery({ timestamp, signatures }))).toBe(true)
    }
  )

  it.each([TOLERANCE_SECONDS + 1, -(TOLERANCE_SECONDS + 1)])(
    "refuses a timestamp %i s away, even when signed",
    (offset) => {
      const timestamp = String(NOW + offset)
      const signatures = v1(SECRET, "evt_1", timestamp, BODY)

      expect(verifySignature(delivery({ timestamp, signatures }))).toBe(false)
    }
  )

  it.each(["1800000000.5", "1.8e9", "", " 1800000000", "-1800000000"])(
    "refuses the timestamp %j",
    (timestamp) => {
      const signatures = v1(SECRET, "evt_1", timestamp, BODY)

      expect(verifySignature(delivery({ timestamp, signatures }))).toBe(false)
    }
  )

  it("skips items of other versions, even with the right digest", () => {
    const digest = sign(SECRET, "evt_1", String(NOW), BODY).toString("base64")

    expect(verifySignature(delivery({ signatures: `v1a,${digest}` }))).toBe(
      false
    )
    expect(verifySignature(delivery({ signatures: `v2a,${digest}` }))).toBe(
      false
    )
  })

  it.each([
    ["bad base64", "v1,***"],
    ["a short digest", `v1,${randomBytes(16).toString("base64")}`],
    ["a long digest", `v1,${randomBytes(33).toString("base64")}`],
    ["no items", ""],
  ])("refuses %s without throwing", (_case, signatures) => {
    expect(verifySignature(delivery({ signatures }))).toBe(false)
  })

  it("refuses a secret without the prefix", () => {
    expect(verifySignature(delivery({ secret: SECRET.slice(6) }))).toBe(false)
  })
})

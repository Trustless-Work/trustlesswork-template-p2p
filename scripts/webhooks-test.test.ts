import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"

import { beforeEach, describe, expect, it, vi } from "vitest"

import { inboxRowOf } from "@/lib/webhooks/envelope.schema"
import { verifySignature } from "@/lib/webhooks/standard-webhooks"

import {
  DEFAULT_URL,
  type Delivery,
  isLocalUrl,
  runWebhooksTest,
  type WebhooksTestDeps,
} from "./webhooks-test"

const SECRET = `whsec_${randomBytes(24).toString("base64")}`
const NOW_MS = Date.UTC(2026, 11, 24, 12, 0, 0)
const CONTRACT = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"

let lines: string[]
let sent: { url: string; delivery: Delivery }[]
let answers: number[]
let deps: WebhooksTestDeps

const run = (...argv: string[]) =>
  runWebhooksTest(argv, deps, (line) => lines.push(line))

/** What the receiver would decide about a delivery, with the app's own code. */
function receive({ headers, body }: Delivery, nowMs = NOW_MS) {
  const isAuthentic = verifySignature({
    secret: SECRET,
    id: headers["webhook-id"] ?? "",
    timestamp: headers["webhook-timestamp"] ?? "",
    signatures: headers["webhook-signature"] ?? "",
    body: Buffer.from(body),
    nowSeconds: Math.floor(nowMs / 1000),
  })
  const entry = inboxRowOf(
    {
      id: headers["webhook-id"] ?? "",
      timestamp: headers["webhook-timestamp"] ?? "",
    },
    JSON.parse(body) as Record<string, unknown>
  )
  return { isAuthentic, entry }
}

beforeEach(() => {
  lines = []
  sent = []
  answers = [204, 200]
  deps = {
    secret: SECRET,
    network: "testnet",
    nowMs: () => NOW_MS,
    post: vi.fn(async (url: string, delivery: Delivery) => {
      sent.push({ url, delivery })
      return answers[sent.length - 1] ?? 500
    }),
  }
})

describe("webhooks:test", () => {
  it("sends one event the receiver accepts as authentic, with no odd field", async () => {
    expect(await run()).toBe(true)

    expect(sent).toHaveLength(1)
    expect(sent[0]?.url).toBe(DEFAULT_URL)
    const { isAuthentic, entry } = receive(sent[0]!.delivery)
    expect(isAuthentic).toBe(true)
    expect(entry?.oddFields).toEqual([])
    expect(entry?.row).toMatchObject({
      type: "escrow.deposited",
      network: "testnet",
      ignored: null,
      ledgerSeq: BigInt(NOW_MS / 1000),
      txIndex: 0,
      eventIndex: 0,
    })
    expect(lines).toEqual(["204", "As expected (204)."])
  })

  it("--type and --contract go into the envelope", async () => {
    await run("--type", "escrow.released", "--contract", CONTRACT)
    const { entry } = receive(sent[0]!.delivery)
    expect(entry?.row).toMatchObject({
      type: "escrow.released",
      contractId: CONTRACT,
    })
  })

  it("--duplicate sends the same delivery twice: 204 then 200", async () => {
    expect(await run("--duplicate")).toBe(true)
    expect(sent).toHaveLength(2)
    expect(sent[1]?.delivery).toEqual(sent[0]?.delivery)
    expect(lines).toEqual(["204", "200", "As expected (204, 200)."])
  })

  it("--bad-signature is refused by the receiver's verifier, and 401 is expected", async () => {
    answers = [401]
    expect(await run("--bad-signature")).toBe(true)
    const { isAuthentic, entry } = receive(sent[0]!.delivery)
    expect(isAuthentic).toBe(false)
    expect(entry?.oddFields).toEqual([])
  })

  it("--old-timestamp is signed right but out of the 5 minutes: 401 expected", async () => {
    answers = [401]
    expect(await run("--old-timestamp")).toBe(true)
    const { delivery } = sent[0]!
    expect(receive(delivery).isAuthentic).toBe(false)
    // The same delivery at its own time is authentic: only the age fails.
    const signedAt = Number(delivery.headers["webhook-timestamp"]) * 1000
    expect(receive(delivery, signedAt).isAuthentic).toBe(true)
  })

  it("an unexpected answer fails the run", async () => {
    answers = [401]
    expect(await run()).toBe(false)
    expect(lines.at(-1)).toBe("Unexpected: expected 204.")
  })

  it("prints status codes only: never the secret, the signature or the body", async () => {
    await run("--duplicate")
    const output = lines.join("\n")
    const { headers, body } = sent[0]!.delivery
    expect(output).not.toContain(SECRET.slice(6, 20))
    expect(output).not.toContain(headers["webhook-signature"]!.slice(3, 20))
    expect(output).not.toContain(headers["webhook-id"])
    expect(output).not.toContain(body.slice(0, 20))
  })

  it("refuses a URL that is not on this machine, and posts nothing", async () => {
    for (const url of [
      "https://example.com/api/webhooks/trustless-work",
      "http://192.168.1.10:3000/api/webhooks/trustless-work",
      "http://localhost.example.com/x",
      "ftp://localhost/x",
      "file:///etc/passwd",
      "not a url",
    ]) {
      expect(await run("--url", url)).toBe(false)
    }
    expect(sent).toEqual([])
  })

  it("refuses without the secret, and bad arguments", async () => {
    expect(await run("--contract", "GABC")).toBe(false)
    expect(await run("--type", "x".repeat(65))).toBe(false)
    expect(await run("--unknown")).toBe(false)
    deps = { ...deps, secret: undefined }
    expect(await run()).toBe(false)
    expect(lines.at(-1)).toContain("TRUSTLESS_WORK_WEBHOOK_SECRET")
    expect(sent).toEqual([])
  })

  it("isLocalUrl accepts this machine only", () => {
    expect(
      isLocalUrl("http://localhost:3100/api/webhooks/trustless-work")
    ).toBe(true)
    expect(isLocalUrl("http://127.0.0.1:3000/x")).toBe(true)
    expect(isLocalUrl("http://[::1]:3000/x")).toBe(true)
    expect(isLocalUrl("https://my-tunnel.trycloudflare.com/x")).toBe(false)
  })
})

describe("plain node", () => {
  it("loads the command with scripts/src-loader.mjs", () => {
    // Fails when a file on the command's import path stops being plain-node TypeScript.
    const out = execFileSync(
      process.execPath,
      [
        "--import",
        "./scripts/src-loader.mjs",
        "--input-type=module",
        "-e",
        'const m = await import("./scripts/webhooks-test.ts"); console.log(typeof m.runWebhooksTest)',
      ],
      { encoding: "utf8" }
    )
    expect(out.trim()).toBe("function")
  })
})

// pnpm webhooks:test [--type <type>] [--contract C…] [--duplicate] [--bad-signature] [--old-timestamp] [--url <local url>]
// Sends a signed Trustless Work test event to the local receiver, without a tunnel or an escrow
// (docs/guides/setup.md §5). It signs with the secret of .env, posts to a local URL only, and prints
// the status codes only: never the secret, the signature or the body.
// Runs with plain `node` through scripts/src-loader.mjs, which resolves the app's `@/` imports.
import { randomBytes, randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

import { StrKey } from "@stellar/stellar-sdk"

import { sign, TOLERANCE_SECONDS } from "@/lib/webhooks/standard-webhooks"

export const DEFAULT_URL = "http://localhost:3000/api/webhooks/trustless-work"
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"]
const TYPE_MAX = 64
const CONTRACT = /^C[A-Z2-7]{55}$/
const USAGE =
  "Usage: pnpm webhooks:test [--type escrow.deposited] [--contract C…] [--duplicate] [--bad-signature] [--old-timestamp] [--url http://localhost:3000/api/webhooks/trustless-work]"

export interface Delivery {
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

export interface WebhooksTestDeps {
  /** `TRUSTLESS_WORK_WEBHOOK_SECRET`. */
  readonly secret: string | undefined
  /** The app's Stellar network: the envelope's `data.network`. */
  readonly network: string
  /** Posts and answers the status code. */
  post(url: string, delivery: Delivery): Promise<number>
  readonly nowMs: () => number
}

export interface TestEvent {
  readonly id: string
  readonly type: string
  readonly contractId: string
  readonly network: string
  readonly timestampSeconds: number
}

/** True for http(s) on this machine only: the command never posts anywhere else. */
export function isLocalUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      LOCAL_HOSTS.includes(url.hostname)
    )
  } catch {
    return false
  }
}

/**
 * The envelope of `docs/platforms/trustless-work.md` §7, as Trustless Work sends it: the order
 * fields are JSON numbers and `txHash` is lowercase hex, so the receiver stores it without a
 * `webhook.odd_fields` warning.
 */
export function envelopeOf(event: TestEvent): string {
  return JSON.stringify({
    id: event.id,
    type: event.type,
    timestamp: new Date(event.timestampSeconds * 1000).toISOString(),
    data: {
      network: event.network,
      contractId: event.contractId,
      txHash: randomBytes(32).toString("hex"),
      ledgerSeq: event.timestampSeconds,
      txIndex: 0,
      eventIndex: 0,
      escrow: null,
    },
  })
}

/** The Standard Webhooks headers of a delivery signed with `secret` (TW-WH-4). */
export function signedDelivery(
  secret: string,
  id: string,
  timestampSeconds: number,
  body: string
): Delivery {
  const timestamp = String(timestampSeconds)
  const signature = sign(secret, id, timestamp, Buffer.from(body)).toString(
    "base64"
  )
  return {
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    },
    body,
  }
}

/** Returns false when it refuses, or when an answer is not the expected one. */
export async function runWebhooksTest(
  argv: readonly string[],
  deps: WebhooksTestDeps,
  print: (line: string) => void
): Promise<boolean> {
  let values
  try {
    ;({ values } = parseArgs({
      args: [...argv],
      options: {
        type: { type: "string", default: "escrow.deposited" },
        contract: { type: "string" },
        duplicate: { type: "boolean", default: false },
        "bad-signature": { type: "boolean", default: false },
        "old-timestamp": { type: "boolean", default: false },
        url: { type: "string", default: DEFAULT_URL },
      },
    }))
  } catch {
    print(USAGE)
    return false
  }
  if (!isLocalUrl(values.url)) {
    print("Refused: only a URL on this machine (localhost, 127.0.0.1, [::1]).")
    return false
  }
  if (values.type.length === 0 || values.type.length > TYPE_MAX) {
    print(`Refused: --type takes 1 to ${TYPE_MAX} characters.`)
    return false
  }
  if (values.contract !== undefined && !CONTRACT.test(values.contract)) {
    print("Refused: --contract takes a contract address (C…, 56 characters).")
    return false
  }
  if (!deps.secret?.startsWith("whsec_")) {
    print(
      "Refused: set TRUSTLESS_WORK_WEBHOOK_SECRET (whsec_…) in .env, the same the app uses."
    )
    return false
  }

  const nowSeconds = Math.floor(deps.nowMs() / 1000)
  const timestampSeconds = values["old-timestamp"]
    ? nowSeconds - 2 * TOLERANCE_SECONDS
    : nowSeconds
  const id = `webhooks-test-${randomUUID()}`
  const body = envelopeOf({
    id,
    type: values.type,
    contractId:
      values.contract ?? StrKey.encodeContract(randomBytes(32)).toString(),
    network: deps.network,
    timestampSeconds,
  })
  // A key nobody holds: the receiver must refuse it.
  const key = values["bad-signature"]
    ? `whsec_${randomBytes(32).toString("base64")}`
    : deps.secret
  const delivery = signedDelivery(key, id, timestampSeconds, body)

  const isRefused = values["bad-signature"] || values["old-timestamp"]
  const expected = isRefused ? [401] : values.duplicate ? [204, 200] : [204]
  const answers: number[] = []
  for (let attempt = 0; attempt < expected.length; attempt += 1) {
    const status = await deps.post(values.url, delivery)
    answers.push(status)
    print(String(status))
  }
  const isExpected = answers.every(
    (status, index) => status === expected[index]
  )
  print(
    isExpected
      ? `As expected (${expected.join(", ")}).`
      : `Unexpected: expected ${expected.join(", ")}.`
  )
  return isExpected
}

async function post(url: string, { headers, body }: Delivery): Promise<number> {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  })
  return response.status
}

async function main(): Promise<void> {
  const { serverEnv } = await import("@/lib/env/server")
  const { clientEnv } = await import("@/lib/env")
  const done = await runWebhooksTest(
    process.argv.slice(2),
    {
      secret: serverEnv.webhooks.secret,
      network: clientEnv.stellar.network,
      post,
      nowMs: Date.now,
    },
    (line) => process.stdout.write(`${line}\n`)
  )
  if (!done) process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    // The name only: a message can repeat a header or the body.
    const name = error instanceof Error ? error.name : "unknown error"
    process.stderr.write(`Failed: ${name}. Is the app running?\n`)
    process.exitCode = 1
  })
}

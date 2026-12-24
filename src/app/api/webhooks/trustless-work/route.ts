import { after } from "next/server"

import { ApiError } from "@/lib/api/api-error"
import { readLimitedBody } from "@/lib/api/read-limited-body"
import { withRequest } from "@/lib/api/with-request"
import { serverEnv } from "@/lib/env/server"
import { inboxRowOf } from "@/lib/webhooks/envelope.schema"
import {
  isFreshTimestamp,
  verifySignature,
} from "@/lib/webhooks/standard-webhooks"
import { describeError } from "@/lib/logger"
import { reconcileOrder } from "@/server/reconciliation"
import { processEvent, storeEvent } from "@/server/webhook-inbox"

/** About 10× the largest escrow object seen (research.md §1). */
const MAX_BODY_BYTES = 65_536

/** Never a body: a refusal explains nothing (BFF_SECURITY). */
const empty = (status: number) => new Response(null, { status })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * Public: no session and no same-origin check, because the Standard Webhooks signature is the
 * authentication (BFF_SECURITY, escrow-integration §8). Order of checks: contracts/webhooks-api.md.
 *
 * The event is stored before the answer, so a 2xx means "stored", never "processed" (FR-010).
 * No audit row: a refusal writes nothing at all (FR-007), so an unsigned flood cannot grow the
 * append-only `AuditLog`, and the `WebhookEvent` row is already the record of an accepted delivery.
 * Processing runs after the answer (`after`, best effort): the answer never waits for it, and
 * what it leaves `RECEIVED` or `FAILED` is retried by the scheduler (#58).
 */
export const POST = withRequest(
  { action: "webhook.receive", entityType: "WebhookEvent", audit: false },
  async (
    request,
    _context: RouteContext<"/api/webhooks/trustless-work">,
    { log, requestId }
  ) => {
    const reject = (status: number, step: string) => {
      log.warn("webhook.rejected", { step })
      return empty(status)
    }

    const secret = serverEnv.webhooks.secret
    if (!secret) return reject(503, "not_configured")

    let body: Uint8Array
    try {
      body = await readLimitedBody(request, MAX_BODY_BYTES)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      return reject(error.status, error.status === 413 ? "size" : "interrupted")
    }

    const id = request.headers.get("webhook-id")
    const timestamp = request.headers.get("webhook-timestamp")
    const signatures = request.headers.get("webhook-signature")
    if (!id || !timestamp || !signatures) return reject(401, "headers")

    const nowSeconds = Math.floor(Date.now() / 1000)
    if (!isFreshTimestamp(timestamp, nowSeconds)) {
      return reject(401, "timestamp")
    }
    if (
      !verifySignature({ secret, id, timestamp, signatures, body, nowSeconds })
    ) {
      return reject(401, "signature")
    }

    // Authentic from here on: only an unusable body is refused (FR-006, TW-WH-7).
    let json: unknown
    try {
      json = JSON.parse(new TextDecoder().decode(body))
    } catch {
      return reject(400, "json")
    }
    if (!isRecord(json)) return reject(400, "json")

    const entry = inboxRowOf({ id, timestamp }, json)
    if (!entry) {
      log.warn("webhook.unstorable", { idLength: id.length })
      return empty(204)
    }
    const { row, oddFields } = entry
    if (oddFields.length > 0) {
      log.warn("webhook.odd_fields", { eventId: row.id, fields: oddFields })
    }
    if (row.ignored === "UNEXPECTED_SHAPE" || row.ignored === "ID_MISMATCH") {
      log.error("webhook.unexpected_shape", {
        alert: true,
        eventId: row.id,
        reason: row.ignored,
      })
    }

    const { result, status } = await storeEvent(row)
    log.info("webhook.stored", {
      eventId: row.id,
      type: row.type,
      status,
      result,
    })
    if (result === "created" && status === "RECEIVED") {
      after(async () => {
        try {
          await processEvent(row.id, { requestId, reconcile: reconcileOrder })
        } catch (error) {
          // The row stays RECEIVED: the scheduler retries it.
          log.warn("webhook.process_error", {
            eventId: row.id,
            ...describeError(error),
          })
        }
      })
    }
    return empty(result === "created" ? 204 : 200)
  }
)

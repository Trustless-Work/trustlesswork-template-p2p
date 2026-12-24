import "server-only"

import { randomUUID } from "node:crypto"

import type { AuditOutcome } from "@/generated/prisma/enums"
import { createLogger, describeError, type Logger } from "@/lib/logger"

import { ApiError } from "./api-error"
import { type AuditActor, writeAuditLog } from "./audit-log"

const REQUEST_ID_HEADER = "x-request-id"
const MUTATING_METHODS = ["POST", "PUT", "PATCH", "DELETE"]
const INTERNAL_ERROR = "INTERNAL_ERROR"

interface RequestOptions {
  /** `<entity>.<verb>`, for example `offer.create`. */
  readonly action: string
  /** Name of the Prisma model. */
  readonly entityType: string
  /** False only where the route's own record replaces the entry, and a refusal must write nothing. */
  readonly audit?: boolean
}

interface RequestAudit {
  setActor(actor: AuditActor): void
  setEntity(id: string): void
  addMetadata(metadata: Readonly<Record<string, unknown>>): void
  /**
   * The handler wrote the success entry in the transaction of its change. A success answer then
   * writes nothing more; a rejection or an error still writes its own entry.
   */
  recordedInTransaction(): void
}

export interface RequestScope {
  /** Store it in every record the request writes. */
  readonly requestId: string
  readonly log: Logger
  readonly audit: RequestAudit
}

type RouteHandler<TRequest extends Request, TContext> = (
  request: TRequest,
  context: TContext,
  scope: RequestScope
) => Response | Promise<Response>

interface HandlerResult {
  readonly response: Response
  readonly errorCode: string | null
}

function outcomeOf(status: number): AuditOutcome {
  if (status >= 500) return "ERROR"
  return status >= 400 ? "REJECTED" : "SUCCESS"
}

function toErrorResult(
  error: unknown,
  { requestId, log }: RequestScope
): HandlerResult {
  if (!(error instanceof ApiError)) {
    log.error("request.unexpected_error", describeError(error))
  } else if (error.cause !== undefined) {
    log.warn("request.error_cause", describeError(error.cause))
  }

  const { status, code, message } =
    error instanceof ApiError
      ? error
      : new ApiError(500, INTERNAL_ERROR, "Something went wrong")

  return {
    response: Response.json({ code, message, requestId }, { status }),
    errorCode: code,
  }
}

/**
 * Wraps every route handler: request id, start and end logs, stable errors, and one audit
 * entry per mutating request. It does not check session, origin or role: the route does.
 */
export function withRequest<TContext, TRequest extends Request = Request>(
  { action, entityType, audit = true }: RequestOptions,
  handler: RouteHandler<TRequest, TContext>
): (request: TRequest, context: TContext) => Promise<Response> {
  return async (request, context) => {
    const startedAt = performance.now()
    const requestId = randomUUID()
    const log = createLogger({ requestId, action })

    let actor: AuditActor | null = null
    let entityId: string | null = null
    let metadata: Readonly<Record<string, unknown>> = {}
    let recorded = false

    const scope: RequestScope = {
      requestId,
      log,
      audit: {
        setActor: (value) => {
          actor = value
        },
        setEntity: (id) => {
          entityId = id
        },
        addMetadata: (values) => {
          metadata = { ...metadata, ...values }
        },
        recordedInTransaction: () => {
          recorded = true
        },
      },
    }

    log.info("request.start", {
      method: request.method,
      path: new URL(request.url).pathname,
    })

    let result: HandlerResult
    try {
      const response = await handler(request, context, scope)
      result = {
        response,
        errorCode: response.status >= 400 ? `HTTP_${response.status}` : null,
      }
    } catch (error) {
      result = toErrorResult(error, scope)
    }

    const { response, errorCode } = result
    const outcome = outcomeOf(response.status)

    const alreadyRecorded = recorded && outcome === "SUCCESS"
    if (
      audit &&
      MUTATING_METHODS.includes(request.method) &&
      !alreadyRecorded
    ) {
      try {
        await writeAuditLog({
          requestId,
          action,
          entityType,
          entityId,
          actor,
          outcome,
          errorCode,
          metadata,
        })
      } catch (error) {
        // The action already happened: an error here would invite the caller to repeat it.
        log.error("audit.write_failed", {
          outcome,
          entityId,
          ...describeError(error),
        })
      }
    }

    log.info("request.end", {
      status: response.status,
      outcome,
      errorCode,
      durationMs: Math.round(performance.now() - startedAt),
    })

    // A copy, because the headers of some responses, such as redirects, are read-only.
    const headers = new Headers(response.headers)
    headers.set(REQUEST_ID_HEADER, requestId)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}

import { z } from "zod"

export type HttpErrorKind =
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "client"
  | "server"
  | "network"
  | "invalid_response"

interface HttpErrorDetails {
  readonly kind: HttpErrorKind
  readonly status: number | null
  readonly code?: string
  readonly requestId?: string
  /** A `429` that says when to try again. */
  readonly retryAfterSeconds?: number
  readonly cause?: unknown
}

export class HttpError extends Error {
  readonly kind: HttpErrorKind
  readonly status: number | null
  readonly code: string | undefined
  readonly requestId: string | undefined
  readonly retryAfterSeconds: number | undefined

  constructor(message: string, details: HttpErrorDetails) {
    super(message, { cause: details.cause })
    this.name = "HttpError"
    this.kind = details.kind
    this.status = details.status
    this.code = details.code
    this.requestId = details.requestId
    this.retryAfterSeconds = details.retryAfterSeconds
  }
}

export interface RequestOptions {
  readonly signal?: AbortSignal
  readonly headers?: Readonly<Record<string, string>>
}

type UnauthorizedHandler = (error: HttpError) => void

const KIND_BY_STATUS: Readonly<Record<number, HttpErrorKind>> = {
  400: "validation",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "validation",
  429: "rate_limited",
}

const errorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string().optional(),
  // Never makes the rest of the error unreadable.
  retryAfterSeconds: z.number().nonnegative().optional().catch(undefined),
})

const unauthorizedHandlers = new Set<UnauthorizedHandler>()

/** Runs on every 401. Returns the function that removes the handler. */
export function onUnauthorized(handler: UnauthorizedHandler): () => void {
  unauthorizedHandlers.add(handler)
  return () => {
    unauthorizedHandlers.delete(handler)
  }
}

function kindOf(status: number): HttpErrorKind {
  return KIND_BY_STATUS[status] ?? (status >= 500 ? "server" : "client")
}

async function toHttpError(response: Response): Promise<HttpError> {
  const body: unknown = await response.json().catch(() => null)
  const { data } = errorBodySchema.safeParse(body)

  return new HttpError(
    data?.message ?? `Request failed with status ${response.status}`,
    {
      kind: kindOf(response.status),
      status: response.status,
      code: data?.code,
      requestId: data?.requestId,
      retryAfterSeconds: data?.retryAfterSeconds,
    }
  )
}

async function request(
  method: string,
  path: string,
  body: unknown,
  { signal, headers }: RequestOptions = {}
): Promise<unknown> {
  const hasBody = body !== undefined

  try {
    const response = await fetch(path, {
      method,
      signal,
      headers: {
        Accept: "application/json",
        ...(hasBody && { "Content-Type": "application/json" }),
        ...headers,
      },
      body: hasBody ? JSON.stringify(body) : undefined,
    })

    if (!response.ok) {
      const error = await toHttpError(response)
      if (error.kind === "unauthorized") {
        unauthorizedHandlers.forEach((handler) => handler(error))
      }
      throw error
    }

    const text = await response.text()
    if (text === "") return null

    try {
      return JSON.parse(text) as unknown
    } catch (cause) {
      throw new HttpError("The response is not valid JSON", {
        kind: "invalid_response",
        status: response.status,
        cause,
      })
    }
  } catch (error) {
    if (error instanceof HttpError || signal?.aborted) throw error

    throw new HttpError("The server could not be reached", {
      kind: "network",
      status: null,
      cause: error,
    })
  }
}

/** Responses are `unknown` on purpose: services parse them with Zod. */
export const http = {
  get: (path: string, options?: RequestOptions) =>
    request("GET", path, undefined, options),
  post: (path: string, body?: unknown, options?: RequestOptions) =>
    request("POST", path, body, options),
  put: (path: string, body?: unknown, options?: RequestOptions) =>
    request("PUT", path, body, options),
  patch: (path: string, body?: unknown, options?: RequestOptions) =>
    request("PATCH", path, body, options),
  delete: (path: string, body?: unknown, options?: RequestOptions) =>
    request("DELETE", path, body, options),
}

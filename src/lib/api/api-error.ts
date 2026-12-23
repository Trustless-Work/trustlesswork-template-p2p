interface ApiErrorOptions {
  /** Logged without its message, never returned. */
  readonly cause?: unknown
}

/** An expected failure. Its code and message are returned to the caller as they are. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(
    status: number,
    code: string,
    message: string,
    options: ApiErrorOptions = {}
  ) {
    super(message, options)
    this.name = "ApiError"
    this.status = status
    this.code = code
  }
}

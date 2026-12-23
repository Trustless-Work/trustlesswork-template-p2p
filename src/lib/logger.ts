import "server-only"

import { redactRecord } from "./redact"

export type LogFields = Readonly<Record<string, unknown>>
type LogLevel = "info" | "warn" | "error"
export type Logger = Record<
  LogLevel,
  (event: string, fields?: LogFields) => void
>

/** One JSON line per event. The context, such as `requestId`, wins over the fields. */
export function createLogger(context: LogFields = {}): Logger {
  function write(level: LogLevel, event: string, fields: LogFields = {}): void {
    console[level](
      JSON.stringify({
        ...redactRecord(fields),
        ...redactRecord(context),
        time: new Date().toISOString(),
        level,
        event,
      })
    )
  }

  return {
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  }
}

/**
 * Name, code and location of an error. Never its message: Prisma and upstream messages
 * can repeat the data of the call.
 */
export function describeError(error: unknown): LogFields {
  if (!(error instanceof Error)) return { errorName: typeof error }

  return {
    errorName: error.name,
    errorCode:
      "code" in error && typeof error.code === "string"
        ? error.code
        : undefined,
    errorFrames: (error.stack ?? "")
      .replace(error.message, "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("at ")),
  }
}

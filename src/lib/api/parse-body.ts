import "server-only"

import type { z } from "zod"

import { ApiError } from "./api-error"

export async function parseBody<TSchema extends z.ZodType>(
  request: Request,
  schema: TSchema
): Promise<z.output<TSchema>> {
  const body: unknown = await request.json().catch(() => undefined)
  const result = schema.safeParse(body)
  if (result.success) return result.data

  const fields = result.error.issues.map(({ path }) => path.join("."))
  throw new ApiError(
    400,
    "VALIDATION_FAILED",
    `The request is not valid: ${[...new Set(fields)].join(", ") || "body"}`
  )
}

import "server-only"

import type { z } from "zod"

import { ApiError } from "./api-error"

function parse<TSchema extends z.ZodType>(
  input: unknown,
  schema: TSchema,
  whole: string
): z.output<TSchema> {
  const result = schema.safeParse(input)
  if (result.success) return result.data

  const fields = result.error.issues.map(({ path }) => path.join("."))
  throw new ApiError(
    400,
    "VALIDATION_FAILED",
    `The request is not valid: ${[...new Set(fields)].join(", ") || whole}`
  )
}

export async function parseBody<TSchema extends z.ZodType>(
  request: Request,
  schema: TSchema
): Promise<z.output<TSchema>> {
  const body: unknown = await request.json().catch(() => undefined)
  return parse(body, schema, "body")
}

/** A name that comes twice keeps its last value. */
export function parseQuery<TSchema extends z.ZodType>(
  request: Request,
  schema: TSchema
): z.output<TSchema> {
  const { searchParams } = new URL(request.url)
  return parse(Object.fromEntries(searchParams), schema, "query")
}

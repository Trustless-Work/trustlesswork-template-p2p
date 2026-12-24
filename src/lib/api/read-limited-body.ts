import "server-only"

import { ApiError } from "./api-error"

const tooLarge = () =>
  new ApiError(413, "FILE_TOO_LARGE", "The file is larger than allowed")

/**
 * Reads the whole body, refusing it as soon as it passes `maxBytes`. Next.js puts no limit on a
 * route handler body, and `request.formData()` would read any size into memory (research.md). The
 * announced `Content-Length` refuses early; the bytes that really arrive decide, because the header
 * can be missing or false.
 */
export async function readLimitedBody(
  request: Request,
  maxBytes: number
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    throw tooLarge()
  }
  if (!request.body) return new Uint8Array()

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0

  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>
    try {
      chunk = await reader.read()
    } catch (cause) {
      throw new ApiError(
        400,
        "UPLOAD_INTERRUPTED",
        "The upload was interrupted",
        { cause }
      )
    }
    if (chunk.done) break

    size += chunk.value.byteLength
    if (size > maxBytes) {
      // Stop receiving: the client may still be sending.
      await reader.cancel().catch(() => undefined)
      throw tooLarge()
    }
    chunks.push(chunk.value)
  }

  const body = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.byteLength
  }
  return body
}

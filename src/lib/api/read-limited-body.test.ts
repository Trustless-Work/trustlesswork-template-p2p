import { describe, expect, it } from "vitest"

import { readLimitedBody } from "./read-limited-body"

const CAP = 1000

interface Source {
  readonly request: Request
  /** Chunks the route asked for. */
  readonly pulled: () => number
  readonly cancelled: () => boolean
}

/** A request whose body arrives in chunks, as a chunked upload does, and records what was read. */
function upload(
  chunks: readonly number[],
  { contentLength, failAt }: { contentLength?: string; failAt?: number } = {}
): Source {
  let pulled = 0
  let cancelled = false
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (pulled === failAt) {
          controller.error(new Error("connection reset"))
          return
        }
        const size = chunks[pulled]
        pulled++
        if (size === undefined) controller.close()
        else controller.enqueue(new Uint8Array(size).fill(pulled))
      },
      cancel() {
        cancelled = true
      },
    },
    // Pull only when the reader asks, so the test sees what was read.
    { highWaterMark: 0 }
  )
  const headers = new Headers()
  if (contentLength !== undefined) headers.set("content-length", contentLength)
  const request = new Request("http://localhost/api/upload", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  } as RequestInit)

  return { request, pulled: () => pulled, cancelled: () => cancelled }
}

const TOO_LARGE = { status: 413, code: "FILE_TOO_LARGE" }

describe("readLimitedBody (FR-007)", () => {
  it("returns every byte, in order, up to exactly the cap", async () => {
    const { request } = upload([400, 600])

    const body = await readLimitedBody(request, CAP)

    expect(body).toHaveLength(CAP)
    expect(body[0]).toBe(1)
    expect(body[CAP - 1]).toBe(2)
  })

  it("refuses an announced size above the cap without reading anything", async () => {
    const source = upload([10], { contentLength: String(CAP + 1) })

    await expect(readLimitedBody(source.request, CAP)).rejects.toMatchObject(
      TOO_LARGE
    )
    expect(source.pulled()).toBe(0)
  })

  it.each([
    ["missing", undefined],
    ["false", "10"],
    ["not a number", "abc"],
  ])(
    "counts what arrives when the size is %s, and stops one byte over the cap",
    async (_, contentLength) => {
      const source = upload([600, 401, 5000, 5000], { contentLength })

      await expect(readLimitedBody(source.request, CAP)).rejects.toMatchObject(
        TOO_LARGE
      )
      expect(source.cancelled()).toBe(true)
      // The two chunks after the one that passed the cap were never asked for.
      expect(source.pulled()).toBe(2)
    }
  )

  it("refuses an interrupted upload", async () => {
    const source = upload([100, 100], { failAt: 1 })

    await expect(readLimitedBody(source.request, CAP)).rejects.toMatchObject({
      status: 400,
      code: "UPLOAD_INTERRUPTED",
    })
  })

  it("reads an empty body as no bytes", async () => {
    const request = new Request("http://localhost/api/upload", {
      method: "POST",
    })

    await expect(readLimitedBody(request, CAP)).resolves.toHaveLength(0)
  })
})

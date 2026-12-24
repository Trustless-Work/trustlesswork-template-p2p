import { HeadObjectCommand, NotFound } from "@aws-sdk/client-s3"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { serverEnv } from "@/lib/env/server"

import { getObject, ObjectMissingError, putObject, removeObject } from "./index"
import { ensureTestBucket, testStorageClient } from "./testing/bucket"

beforeAll(ensureTestBucket, 40_000)

afterEach(() => {
  vi.unstubAllEnvs()
})

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer())
}

async function exists(key: string): Promise<boolean> {
  try {
    await testStorageClient().send(
      new HeadObjectCommand({ Bucket: serverEnv.storage.bucket, Key: key })
    )
    return true
  } catch (error) {
    if (error instanceof NotFound) return false
    throw error
  }
}

describe("storage on the local service", () => {
  it("stores, reads and removes the exact bytes", async () => {
    const bytes = new Uint8Array(4 * 1024 * 1024).map((_, i) => i % 251)

    const key = await putObject(bytes, "application/pdf")
    expect(await exists(key)).toBe(true)

    const stored = await getObject(key)
    expect(stored.contentType).toBe("application/pdf")
    expect(stored.contentLength).toBe(bytes.byteLength)
    expect((await readAll(stored.body)).equals(Buffer.from(bytes))).toBe(true)

    await removeObject(key)
    expect(await exists(key)).toBe(false)
    await expect(getObject(key)).rejects.toBeInstanceOf(ObjectMissingError)
    await expect(removeObject(key)).resolves.toBeUndefined()
  })

  it("says the storage is unavailable when the service does not answer", async () => {
    vi.resetModules()
    vi.stubEnv("S3_ENDPOINT", "http://127.0.0.1:1")
    const storage = await import("./index")

    await expect(
      storage.putObject(new Uint8Array([1]), "image/png")
    ).rejects.toBeInstanceOf(storage.StorageUnavailableError)
  }, 20_000)
})

import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  getObject,
  ObjectMissingError,
  putObject,
  removeObject,
  StorageUnavailableError,
} from "./index"

const KEY =
  /^evidence\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

afterEach(() => {
  vi.restoreAllMocks()
  vi.doUnmock("server-only")
  vi.doUnmock("@/lib/env/server")
})

function stubSend(result: unknown = {}) {
  return vi
    .spyOn(S3Client.prototype, "send")
    .mockImplementation(() =>
      result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
    )
}

describe("storage", () => {
  it("cannot be loaded where server-only code is rejected", async () => {
    vi.resetModules()
    vi.doMock("server-only", () => {
      throw new Error("client bundle")
    })
    // Its own guard, not only the one of the environment it reads.
    vi.doMock("@/lib/env/server", () => ({ serverEnv: {} }))

    await expect(import("./index")).rejects.toThrow()
  })

  it("stores under a new random key that holds nothing of the caller", async () => {
    const send = stubSend()
    const bytes = new TextEncoder().encode("receipt of Juan Pérez")

    const first = await putObject(bytes, "application/pdf")
    const second = await putObject(bytes, "application/pdf")

    expect(first).toMatch(KEY)
    expect(second).toMatch(KEY)
    expect(second).not.toBe(first)
    const command = send.mock.calls[0]?.[0]
    expect(command).toBeInstanceOf(PutObjectCommand)
    expect(command).toMatchObject({
      input: {
        Bucket: "unit-test",
        Key: first,
        Body: bytes,
        ContentType: "application/pdf",
        ContentLength: bytes.byteLength,
      },
    })
  })

  it("reads and removes by key in the configured bucket", async () => {
    const body = new ReadableStream<Uint8Array>()
    const send = stubSend({
      Body: { transformToWebStream: () => body },
      ContentType: "image/png",
      ContentLength: 3,
    })

    await expect(getObject("evidence/a")).resolves.toEqual({
      body,
      contentType: "image/png",
      contentLength: 3,
    })
    await removeObject("evidence/a")

    const [get, remove] = send.mock.calls.map(([command]) => command)
    expect(get).toBeInstanceOf(GetObjectCommand)
    expect(remove).toBeInstanceOf(DeleteObjectCommand)
    for (const command of [get, remove]) {
      expect(command).toMatchObject({
        input: { Bucket: "unit-test", Key: "evidence/a" },
      })
    }
  })

  it("tells a missing object from a storage that does not answer", async () => {
    stubSend(new NoSuchKey({ message: "missing", $metadata: {} }))
    await expect(getObject("evidence/a")).rejects.toBeInstanceOf(
      ObjectMissingError
    )

    vi.restoreAllMocks()
    stubSend(new Error("connect ECONNREFUSED"))
    await expect(putObject(new Uint8Array([1]), "image/png")).rejects.toThrow(
      StorageUnavailableError
    )
    await expect(removeObject("evidence/a")).rejects.toThrow(
      "The file storage is not available"
    )
  })
})

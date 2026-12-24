import "server-only"

import { randomUUID } from "node:crypto"

import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"

import { serverEnv } from "@/lib/env/server"

/** The service did not answer, refused the credentials, or failed. Nothing is known about the object. */
export class StorageUnavailableError extends Error {
  constructor(options: { cause: unknown }) {
    super("The file storage is not available", options)
    this.name = "StorageUnavailableError"
  }
}

/** The service answered that no object has this key. */
export class ObjectMissingError extends Error {
  constructor() {
    super("The stored file does not exist")
    this.name = "ObjectMissingError"
  }
}

export interface StoredObject {
  readonly body: ReadableStream<Uint8Array>
  readonly contentType: string | undefined
  readonly contentLength: number | undefined
}

let client: S3Client | undefined

function s3(): S3Client {
  const { endpoint, region, credentials } = serverEnv.storage
  client ??= new S3Client({
    endpoint,
    region,
    credentials,
    // s3mock and Supabase need it, and AWS and R2 accept it (research).
    forcePathStyle: true,
    // Some S3-compatible services reject the default checksums; the SHA-256 we record is the proof.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  })
  return client
}

async function send<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof NoSuchKey) throw new ObjectMissingError()
    throw new StorageUnavailableError({ cause: error })
  }
}

/** Stores the bytes under a new random key and returns it. The key holds no data of the caller. */
export async function putObject(
  bytes: Uint8Array,
  contentType: string
): Promise<string> {
  const key = `evidence/${randomUUID()}`
  await send(() =>
    s3().send(
      new PutObjectCommand({
        Bucket: serverEnv.storage.bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
        ContentLength: bytes.byteLength,
      })
    )
  )
  return key
}

export async function getObject(key: string): Promise<StoredObject> {
  const object = await send(() =>
    s3().send(
      new GetObjectCommand({ Bucket: serverEnv.storage.bucket, Key: key })
    )
  )
  if (!object.Body) throw new ObjectMissingError()

  return {
    body: object.Body.transformToWebStream(),
    contentType: object.ContentType,
    contentLength: object.ContentLength,
  }
}

/** Succeeds also when the key does not exist, as S3 does. */
export async function removeObject(key: string): Promise<void> {
  await send(() =>
    s3().send(
      new DeleteObjectCommand({ Bucket: serverEnv.storage.bucket, Key: key })
    )
  )
}

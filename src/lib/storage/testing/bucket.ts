import {
  BucketAlreadyOwnedByYou,
  CreateBucketCommand,
  HeadBucketCommand,
  S3Client,
} from "@aws-sdk/client-s3"

import { serverEnv } from "@/lib/env/server"

const WAIT_MS = 30_000

/** A client of the test bucket, to look at it from outside the module. */
export function testStorageClient(): S3Client {
  const { endpoint, region, credentials } = serverEnv.storage
  return new S3Client({ endpoint, region, credentials, forcePathStyle: true })
}

/** Waits for the local service (CI starts it with the job) and creates the test bucket once. */
export async function ensureTestBucket(): Promise<void> {
  const client = testStorageClient()
  const Bucket = serverEnv.storage.bucket
  const deadline = Date.now() + WAIT_MS

  for (;;) {
    try {
      await client.send(new CreateBucketCommand({ Bucket }))
      break
    } catch (error) {
      if (error instanceof BucketAlreadyOwnedByYou) break
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
  await client.send(new HeadBucketCommand({ Bucket }))
}

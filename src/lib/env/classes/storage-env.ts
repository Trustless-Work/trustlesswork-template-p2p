import { serverEnvSchema } from "../server-env-schema"

/** The private bucket of evidence files (OD-T18). */
export class StorageEnv {
  get endpoint(): string {
    return serverEnvSchema.S3_ENDPOINT
  }

  get region(): string {
    return serverEnvSchema.S3_REGION
  }

  get bucket(): string {
    return serverEnvSchema.S3_BUCKET
  }

  get credentials(): { accessKeyId: string; secretAccessKey: string } {
    return {
      accessKeyId: serverEnvSchema.S3_ACCESS_KEY_ID,
      secretAccessKey: serverEnvSchema.S3_SECRET_ACCESS_KEY,
    }
  }
}

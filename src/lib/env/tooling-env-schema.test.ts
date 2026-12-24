import { describe, expect, it } from "vitest"

import { toTestDatabaseUrl, toTestStorageEndpoint } from "./tooling-env-schema"

describe("toTestDatabaseUrl", () => {
  it.each(["localhost", "127.0.0.1", "db"])(
    "keeps the local server %s and changes the database",
    (host) => {
      expect(toTestDatabaseUrl(`postgresql://p2p:p2p@${host}:5432/p2p`)).toBe(
        `postgresql://p2p:p2p@${host}:5432/p2p_test`
      )
    }
  )

  it.each(["db.example.com", "localhost.example.com"])(
    "refuses the remote server %s",
    (host) => {
      expect(() =>
        toTestDatabaseUrl(`postgresql://p2p:p2p@${host}:5432/p2p`)
      ).toThrow("local")
    }
  )
})

describe("toTestStorageEndpoint", () => {
  it.each(["localhost", "127.0.0.1", "storage"])(
    "accepts the local service on %s",
    (host) => {
      expect(toTestStorageEndpoint(`http://${host}:9090`)).toBe(
        `http://${host}:9090`
      )
    }
  )

  it.each(["s3.us-east-1.amazonaws.com", "storage.example.com"])(
    "refuses the remote service %s",
    (host) => {
      expect(() => toTestStorageEndpoint(`https://${host}`)).toThrow("local")
    }
  )
})

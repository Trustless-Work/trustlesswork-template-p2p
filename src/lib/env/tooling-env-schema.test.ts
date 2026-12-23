import { describe, expect, it } from "vitest"

import { toTestDatabaseUrl } from "./tooling-env-schema"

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

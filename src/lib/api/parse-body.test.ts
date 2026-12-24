import { describe, expect, it } from "vitest"
import { z } from "zod"

import { parseBody, parseQuery } from "./parse-body"

const schema = z.object({ amount: z.string(), note: z.string() })

function requestWith(body: string): Request {
  return new Request("http://localhost/api/test", { method: "POST", body })
}

describe("parseBody", () => {
  it("returns only the fields of the schema", async () => {
    const request = requestWith('{"amount":"1","note":"a","role":"arbiter"}')

    await expect(parseBody(request, schema)).resolves.toEqual({
      amount: "1",
      note: "a",
    })
  })

  it("names the invalid fields, never their values", async () => {
    const request = requestWith('{"amount":7,"note":"private"}')

    await expect(parseBody(request, schema)).rejects.toMatchObject({
      status: 400,
      code: "VALIDATION_FAILED",
      message: "The request is not valid: amount",
    })
  })

  it.each(["", "not json"])("rejects the body %j", async (body) => {
    await expect(parseBody(requestWith(body), schema)).rejects.toMatchObject({
      status: 400,
    })
  })
})

describe("parseQuery", () => {
  it("reads the query, and names what is not valid", () => {
    const at = (query: string) =>
      new Request(`http://localhost/api/test?${query}`)

    expect(parseQuery(at("amount=1&note=a&x=2"), schema)).toEqual({
      amount: "1",
      note: "a",
    })
    expect(() => parseQuery(at("note=a"), schema)).toThrow(
      "The request is not valid: amount"
    )
  })
})

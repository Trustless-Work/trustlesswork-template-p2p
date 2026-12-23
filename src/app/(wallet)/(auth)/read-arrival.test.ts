import { expect, it } from "vitest"

import { readArrival } from "./read-arrival"

it.each([
  [{}, { next: "/market", arrival: undefined }],
  [
    { next: "/orders", reason: "session_expired" },
    { next: "/orders", arrival: "session_expired" },
  ],
  [{ error: "access_denied" }, { next: "/market", arrival: "cancelled" }],
  [
    { next: "https://evil.example", reason: "anything" },
    { next: "/market", arrival: undefined },
  ],
])("reads %j", (params, expected) => {
  expect(readArrival(params)).toEqual(expected)
})

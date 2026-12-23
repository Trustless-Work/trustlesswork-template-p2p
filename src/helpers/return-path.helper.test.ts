import { describe, expect, it } from "vitest"

import { toReturnPath, withReturnPath } from "./return-path.helper"

describe("toReturnPath", () => {
  it.each(["/orders", "/orders/123?tab=chat", "/offers/new"])(
    "keeps %s",
    (path) => {
      expect(toReturnPath(path)).toBe(path)
    }
  )

  it.each([
    "https://evil.example",
    "//evil.example",
    "//evil.example/orders",
    "/\\evil.example",
    "/\t/evil.example",
    "javascript:alert(1)",
    "orders",
    "",
    undefined,
    ["/orders", "/market"],
  ])("ignores %j, which is not a page of the app", (value) => {
    expect(toReturnPath(value)).toBe("/market")
  })

  it.each([
    "/",
    "/login",
    "/signup?next=/orders",
    "/onboarding",
    "/api/me",
    "/x/../login",
  ])("ignores %s, which is not a destination", (value) => {
    expect(toReturnPath(value)).toBe("/market")
  })

  it("does not confuse a page with a similar name", () => {
    expect(toReturnPath("/login-history")).toBe("/login-history")
  })
})

describe("withReturnPath", () => {
  it("adds the page, encoded", () => {
    expect(withReturnPath("/login", "/orders/1?tab=chat")).toBe(
      "/login?next=%2Forders%2F1%3Ftab%3Dchat"
    )
  })

  it.each(["/market", "https://evil.example", undefined])(
    "adds nothing for %s",
    (next) => {
      expect(withReturnPath("/login", next)).toBe("/login")
    }
  )
})

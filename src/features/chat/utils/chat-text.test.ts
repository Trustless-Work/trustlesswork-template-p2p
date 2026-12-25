import { describe, expect, it } from "vitest"

import { HttpError } from "@/lib/http"

import type { ChatItem } from "../schemas/chat-response.schema"
import { announcementOf, describeSendError } from "./chat-text"

const from = (
  role: "buyer" | "seller",
  id: string,
  displayName: string | null = null
): ChatItem => ({
  id,
  author: { role, displayName, shortAddress: "GABC…WXYZ" },
  body: "hi",
  createdAt: "2026-12-25T12:00:00.000Z",
})

describe("announcementOf (FR-026)", () => {
  it("names the other party, by display name or short address", () => {
    expect(
      announcementOf([from("seller", "1", "Sofía")], "buyer", new Set())
    ).toBe("New message from Sofía, seller")
    expect(announcementOf([from("buyer", "1")], "seller", new Set())).toBe(
      "New message from GABC…WXYZ, buyer"
    )
  })

  it("says nothing for the person's own messages", () => {
    expect(announcementOf([from("buyer", "1")], "buyer", new Set())).toBe("")
    expect(
      announcementOf([from("seller", "1")], undefined, new Set(["1"]))
    ).toBe("")
  })

  it("counts several and names the last", () => {
    expect(
      announcementOf(
        [from("seller", "1", "Sofía"), from("buyer", "2", "Bruno")],
        "arbiter",
        new Set()
      )
    ).toBe("2 new messages, the last from Bruno, buyer")
  })
})

describe("describeSendError", () => {
  const refused = (
    code: string,
    extra: Partial<{ retryAfterSeconds: number }> = {}
  ) => new HttpError("x", { kind: "client", status: 400, code, ...extra })

  it("FR-023: gives the seconds to wait", () => {
    expect(
      describeSendError(refused("CHAT_RATE_LIMITED", { retryAfterSeconds: 7 }))
        .description
    ).toContain("Try again in 7 s")
  })

  it("explains a closed order", () => {
    expect(describeSendError(refused("ORDER_STATE_NOT_ALLOWED")).title).toBe(
      "This order is closed"
    )
  })

  it.each([
    new HttpError("x", { kind: "network", status: null }),
    new HttpError("x", { kind: "server", status: 500, code: "INTERNAL_ERROR" }),
    new Error("boom"),
  ])("an unknown result asks to check the chat first", (error) => {
    expect(describeSendError(error).title).toBe(
      "We could not confirm it was sent"
    )
  })
})

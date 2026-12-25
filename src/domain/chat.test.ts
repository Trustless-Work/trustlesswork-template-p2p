import { describe, expect, it } from "vitest"

import {
  CHAT_RATE,
  canReadChat,
  canWriteChat,
  type ChatReader,
  chatWaitSeconds,
} from "./chat"
import { ORDER_STATES, type OrderState } from "./order"

const READERS: readonly ChatReader[] = ["buyer", "seller", "arbiter"]
const OPEN: readonly OrderState[] = [
  "CREATED",
  "IN_CUSTODY",
  "PAYMENT_MARKED",
  "IN_DISPUTE",
]
const CLOSED: readonly OrderState[] = ["COMPLETED", "CANCELLED"]

describe("canReadChat (FR-024)", () => {
  it.each(ORDER_STATES)("the parties read in %s", (state) => {
    expect(canReadChat("buyer", state)).toBe(true)
    expect(canReadChat("seller", state)).toBe(true)
  })

  it("the arbiter reads only in IN_DISPUTE", () => {
    for (const state of ORDER_STATES) {
      expect(canReadChat("arbiter", state)).toBe(state === "IN_DISPUTE")
    }
  })
})

describe("canWriteChat (FR-021, OD-B11)", () => {
  it.each(OPEN)("the parties write in %s", (state) => {
    expect(canWriteChat("buyer", state)).toBe(true)
    expect(canWriteChat("seller", state)).toBe(true)
  })

  it.each(CLOSED)("%s is read-only for everyone", (state) => {
    for (const reader of READERS) {
      expect(canWriteChat(reader, state)).toBe(false)
    }
  })

  it.each(ORDER_STATES)("the arbiter never writes, also in %s", (state) => {
    expect(canWriteChat("arbiter", state)).toBe(false)
  })
})

describe("chatWaitSeconds (FR-023)", () => {
  const now = new Date("2026-12-25T12:00:00.000Z")
  const ago = (ms: number) => new Date(now.getTime() - ms)

  it("lets the 10th message of a minute through", () => {
    const nine = Array.from({ length: 9 }, (_, i) => ago(i * 1000))
    expect(chatWaitSeconds(nine, now)).toBeNull()
  })

  it("refuses the 11th until the oldest of the last 10 is a minute old", () => {
    // The oldest of the ten was sent 45.2 s ago: a place frees in 14.8 s.
    const ten = Array.from({ length: CHAT_RATE.messages }, (_, i) =>
      ago(45_200 - i * 1000)
    )
    expect(chatWaitSeconds(ten, now)).toBe(15)
  })

  it("does not count messages older than the window", () => {
    const old = Array.from({ length: 20 }, () => ago(60_000))
    expect(chatWaitSeconds(old, now)).toBeNull()
  })

  it("waits at least one second", () => {
    const ten = Array.from({ length: 10 }, () => ago(59_999))
    expect(chatWaitSeconds(ten, now)).toBe(1)
  })
})

import { describe, expect, it } from "vitest"

import { HttpError } from "@/lib/http"

import { describeWalletError } from "./wallet-error.helper"

describe("describeWalletError", () => {
  it.each([
    ["This email provider is not supported yet.", /provider/],
    ["That code is wrong or has expired. Request a new one.", /wrong/],
    ["Too many attempts. Try again in a few minutes.", /Too many/],
    [
      "A code was just sent to this address. Wait a minute before requesting another.",
      /just sent/,
    ],
    ["redirect_uri is not registered for this app", /not registered/],
    [
      "kit/vault: add http://localhost:3000 to this app's allowed web origins in the Cavos dashboard",
      /not registered/,
    ],
    ["kit/vault: the user rejected this transaction", /cancelled/],
    ["This sign-in expired. Sign in again.", /expired/],
    [
      "Connecting timed out. Check your connection and try again.",
      /did not answer/,
    ],
  ])("explains %j", (message, title) => {
    expect(describeWalletError(new Error(message)).title).toMatch(title)
    expect(describeWalletError(message).title).toMatch(title)
  })

  it("never shows a text it does not know", () => {
    const { title, description } = describeWalletError(
      new Error("kit/nitro: PCR0 mismatch 0xdeadbeef")
    )

    expect(title + description).not.toMatch(/nitro|deadbeef/)
  })

  it("tells our server apart from the wallet", () => {
    const error = new HttpError("x", { kind: "network", status: null })
    expect(describeWalletError(error).title).toMatch(/server/)
  })
})

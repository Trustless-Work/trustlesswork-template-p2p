import { expect, it } from "vitest"

import { shortenAddress } from "./stellar.helper"

it("shortens an address in the middle", () => {
  expect(
    shortenAddress("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5")
  ).toBe("GBBD…FLA5")
})

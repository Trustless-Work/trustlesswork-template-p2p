import { Keypair } from "@stellar/stellar-sdk"
import { describe, expect, it } from "vitest"

import { isValidAccountAddress, isWalletSignature } from "./wallet-signature"

const wallet = Keypair.random()
const address = wallet.publicKey()
const message = "Sign in — ñ"

function sign(text: string, signer = wallet): Buffer {
  const length = Buffer.byteLength(text)
  return Buffer.from(
    signer.sign(Buffer.from(`Cavos Signed Message:\n${length}\n${text}`))
  )
}

describe("isWalletSignature", () => {
  it("accepts the signature of the wallet, counting bytes and not letters", () => {
    expect(isWalletSignature(address, message, sign(message))).toBe(true)
  })

  it("accepts a signature made by a real Cavos wallet on testnet", () => {
    const signature = Buffer.from(
      "NuDeCaDrQOTl9GNljSxFHU6bRZodiXujCveb66f3L5EU8iSytzYHaE7ctJ0636430Eap9w6y+h6K+I8mV7MiCw==",
      "base64"
    )
    const signer = "GAISZS57X2XZCIVCHUPDUN6SVX4CDLYH2Y5CBHLEM42T4RT46Y2FGZJJ"

    expect(isWalletSignature(signer, "e2e-identity\nñ 1", signature)).toBe(true)
    expect(isWalletSignature(signer, "e2e-identity\nñ 2", signature)).toBe(
      false
    )
  })

  it("rejects a signature without the prefix", () => {
    const signature = Buffer.from(wallet.sign(Buffer.from(message)))
    expect(isWalletSignature(address, message, signature)).toBe(false)
  })

  it("rejects another message and another wallet", () => {
    const other = Keypair.random()

    expect(isWalletSignature(address, message, sign("Sign in"))).toBe(false)
    expect(isWalletSignature(address, message, sign(message, other))).toBe(
      false
    )
    expect(isWalletSignature(other.publicKey(), message, sign(message))).toBe(
      false
    )
  })

  it("rejects a signature of another length", () => {
    expect(isWalletSignature(address, message, Buffer.alloc(63))).toBe(false)
  })
})

describe("isValidAccountAddress", () => {
  it("checks the checksum, not only the format", () => {
    const last = address.endsWith("A") ? "B" : "A"

    expect(isValidAccountAddress(address)).toBe(true)
    expect(isValidAccountAddress(address.slice(0, -1) + last)).toBe(false)
  })
})

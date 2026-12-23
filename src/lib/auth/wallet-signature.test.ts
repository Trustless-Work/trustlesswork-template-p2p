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

import { describe, expect, it } from "vitest"

import { findPaymentMethod } from "@/domain/payment-method"

import {
  paymentAccountChangesSchema,
  paymentAccountSchema,
} from "./payment-account.schema"

const wise = {
  methodCode: "WISE",
  fiatCurrency: "USD",
  label: " Travel ",
  details: { holder: "Ana Pérez", email: " ANA@example.com " },
}

function pathsOf(input: unknown): string[] {
  const { error } = paymentAccountSchema.safeParse(input)
  return (error?.issues ?? []).map(({ path }) => path.join("."))
}

describe("paymentAccountSchema", () => {
  it("cleans the label and the details", () => {
    expect(paymentAccountSchema.parse(wise)).toEqual({
      ...wise,
      label: "Travel",
      details: { holder: "Ana Pérez", email: "ana@example.com" },
    })
  })

  it("names every wrong field at once", () => {
    const input = { ...wise, label: "", details: { holder: "", email: "x" } }
    expect(pathsOf(input)).toEqual(["label", "details.holder", "details.email"])
  })

  it("rejects a method that does not take the currency", () => {
    expect(pathsOf({ ...wise, fiatCurrency: "BRL" })).toEqual(["methodCode"])
    expect(pathsOf({ ...wise, fiatCurrency: "XXX" })).toEqual(["fiatCurrency"])
    expect(pathsOf({ ...wise, methodCode: "CASH" })).toEqual(["methodCode"])
  })

  it("rejects fields that the method does not have", () => {
    const details = { ...wise.details, iban: "x" }
    expect(pathsOf({ ...wise, details })).toEqual(["details"])
  })
})

describe("paymentAccountChangesSchema", () => {
  it("ignores another method and checks the fields of the stored one", () => {
    const method = findPaymentMethod("WISE")
    if (!method) throw new Error("WISE is missing")
    const schema = paymentAccountChangesSchema(method)

    expect(schema.parse({ ...wise, methodCode: "PIX" })).toEqual({
      label: "Travel",
      details: { holder: "Ana Pérez", email: "ana@example.com" },
    })
    expect(schema.safeParse({ ...wise, details: { key: "1" } }).success).toBe(
      false
    )
  })
})

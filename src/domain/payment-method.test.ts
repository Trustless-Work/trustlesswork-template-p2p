import { describe, expect, it } from "vitest"

import {
  checkPaymentDetails,
  FIAT_CURRENCIES,
  findPaymentMethod,
  isFiatCurrency,
  maskPaymentDetails,
  PAYMENT_METHODS,
  paymentMethodsFor,
} from "./payment-method"

function methodOf(code: string) {
  const method = findPaymentMethod(code)
  if (!method) throw new Error(`No method ${code}`)
  return method
}

/** The clean value of the field, or its problem. */
function check(code: string, field: string, value: string) {
  const method = methodOf(code)
  const result = checkPaymentDetails(method, { [field]: value })
  if ("details" in result) return result.details[field]
  return (
    result.problems.find((problem) => problem.field === field)?.message ??
    method.fields.find(({ name }) => name === field)?.normalize(value)
  )
}

describe("catalog (OD-B08)", () => {
  it("is closed", () => {
    expect(isFiatCurrency("EUR")).toBe(true)
    expect(isFiatCurrency("eur")).toBe(false)
    expect(isFiatCurrency("XXX")).toBe(false)
    expect(findPaymentMethod("CASH")).toBeUndefined()
  })

  it("says which methods apply to each currency", () => {
    const codes = (currency: string) =>
      paymentMethodsFor(currency).map(({ code }) => code)

    expect(codes("EUR")).toEqual(["SEPA", "WISE"])
    expect(codes("USD")).toEqual(["ACH", "WISE"])
    expect(codes("BRL")).toEqual(["PIX"])
    expect(codes("CRC")).toEqual(["SINPE_MOVIL"])
    expect(codes("XXX")).toEqual([])
  })

  it("every currency has a method, and every method fits the database and names a real field", () => {
    for (const { code } of FIAT_CURRENCIES) {
      expect(paymentMethodsFor(code)).not.toHaveLength(0)
    }
    for (const { code, fields, identifiedBy } of PAYMENT_METHODS) {
      expect(code).toMatch(/^[A-Z0-9_]{1,32}$/)
      expect(fields.map(({ name }) => name)).toContain(identifiedBy)
    }
    expect(new Set(PAYMENT_METHODS.map(({ code }) => code)).size).toBe(
      PAYMENT_METHODS.length
    )
  })
})

describe("details", () => {
  it("cleans every field", () => {
    expect(
      checkPaymentDetails(methodOf("SEPA"), {
        holder: "  Ana   Sol ",
        iban: "es91 2100 0418 4502 0005 1332",
      })
    ).toEqual({
      details: { holder: "Ana Sol", iban: "ES9121000418450200051332" },
    })
  })

  it("names each missing or invalid field", () => {
    expect(checkPaymentDetails(methodOf("SEPA"), { iban: "ES00" })).toEqual({
      problems: [
        { field: "holder", message: expect.any(String) },
        { field: "iban", message: expect.any(String) },
      ],
    })
  })

  it("rejects a field of another method", () => {
    const details = {
      holder: "Ana Sol",
      iban: "ES9121000418450200051332",
      note: "x",
    }
    expect(checkPaymentDetails(methodOf("SEPA"), details)).toEqual({
      problems: [{ field: null, message: "Unknown field" }],
    })
  })

  it.each([
    ["one digit wrong", "ES9121000418450200051333"],
    ["two digits swapped", "ES9121000418450200053132"],
    ["valid, but outside SEPA", "BR1500000000000010932840814P2"],
    ["too short", "ES91"],
  ])("rejects an IBAN with %s", (_name, iban) => {
    expect(check("SEPA", "iban", iban)).toMatch(/valid IBAN/)
  })

  it.each([
    ["021000021", "021000021"],
    ["0210 0002-1", "021000021"],
    ["021000022", "Enter a valid 9-digit routing number"],
    ["000000000", "Enter a valid 9-digit routing number"],
    ["02100002", "Enter a valid 9-digit routing number"],
  ])("routing number %s gives %s", (value, result) => {
    expect(check("ACH", "routingNumber", value)).toBe(result)
  })

  it.each([
    ["1234", "1234"],
    ["12 34-567", "1234567"],
    ["123", "Enter 4 to 17 digits"],
    ["123456789012345678", "Enter 4 to 17 digits"],
    ["12a4", "Enter 4 to 17 digits"],
  ])("account number %s gives %s", (value, result) => {
    expect(check("ACH", "accountNumber", value)).toBe(result)
  })

  it.each([
    ["123.456.789-09", "12345678909"],
    ["12.345.678/0001-95", "12345678000195"],
    ["+55 (11) 91234-5678", "+5511912345678"],
    [" Ana@Example.com ", "ana@example.com"],
    [
      "123E4567-E89B-12D3-A456-426655440000",
      "123e4567-e89b-12d3-a456-426655440000",
    ],
    ["+1 212 555 0100", "Enter a valid Pix key"],
    ["1234", "Enter a valid Pix key"],
  ])("Pix key %s gives %s", (value, result) => {
    expect(check("PIX", "key", value)).toBe(result)
  })

  it.each([
    ["8888-1234", "88881234"],
    ["+506 8888 1234", "88881234"],
    ["00506 61234567", "61234567"],
    ["506 7123 4567", "71234567"],
    ["50612345", "50612345"],
    ["2222-1234", "Enter a valid 8-digit Costa Rican mobile number"],
    ["888812345", "Enter a valid 8-digit Costa Rican mobile number"],
    ["+1 8888 1234", "Enter a valid 8-digit Costa Rican mobile number"],
  ])("SINPE Móvil phone %s gives %s", (value, result) => {
    expect(check("SINPE_MOVIL", "phone", value)).toBe(result)
  })

  it("Wise needs an email", () => {
    expect(check("WISE", "email", "Ana@Example.com")).toBe("ana@example.com")
    expect(check("WISE", "email", "ana")).toMatch(/valid email/)
  })
})

describe("masked value", () => {
  it.each([
    ["SEPA", { iban: "ES9121000418450200051332" }, "•••• 1332"],
    ["WISE", { email: "ana@example.com" }, "a••••@example.com"],
    ["ACH", { accountNumber: "123456" }, "•••• 56"],
    ["ACH", { accountNumber: "1234" }, "•••• 4"],
    ["SINPE_MOVIL", { phone: "88881234" }, "•••• 34"],
    ["ACH", {}, "••••"],
  ])("%s %j is %s", (code, details, masked) => {
    expect(maskPaymentDetails(methodOf(code), details as never)).toBe(masked)
  })
})

describe("the examples shown in empty inputs", () => {
  it.each(PAYMENT_METHODS)(
    "$code: every field has a valid one",
    ({ fields }) => {
      for (const { example, normalize, findProblem } of fields) {
        expect(findProblem(normalize(example))).toBeNull()
      }
    }
  )
})

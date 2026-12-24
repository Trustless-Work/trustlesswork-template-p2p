import { findTextProblem, toPlainText } from "./plain-text"

/** The closed list of OD-B08. Offers, orders and accounts store these codes: never change or remove one. */
export const FIAT_CURRENCIES = [
  { code: "EUR", name: "Euro" },
  { code: "USD", name: "US dollar" },
  { code: "BRL", name: "Brazilian real" },
  { code: "CRC", name: "Costa Rican colón" },
] as const

export type FiatCurrency = (typeof FIAT_CURRENCIES)[number]["code"]

export interface PaymentField {
  readonly name: string
  readonly label: string
  readonly hint?: string
  /** A valid value, shown in the empty input. */
  readonly example: string
  readonly inputMode?: "text" | "numeric" | "email"
  /** Cleans what people paste. */
  readonly normalize: (value: string) => string
  /** Why the clean value is not valid, or null. */
  readonly findProblem: (value: string) => string | null
}

export interface PaymentMethod {
  readonly code: string
  readonly name: string
  readonly currencies: readonly FiatCurrency[]
  readonly fields: readonly PaymentField[]
  /** The field that people recognize the account by. Lists show it masked. */
  readonly identifiedBy: string
}

const SEPA_COUNTRIES =
  "AD AL AT BE BG CH CY CZ DE DK EE ES FI FR GB GI GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM VA"

function isSepaIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false
  if (!SEPA_COUNTRIES.split(" ").includes(iban.slice(0, 2))) return false

  // ISO 13616: the first four characters go last, letters count from A = 10, and the rest is 1.
  const digits = [...(iban.slice(4) + iban.slice(0, 4))]
    .map((character) => parseInt(character, 36))
    .join("")
  return BigInt(digits) % BigInt(97) === BigInt(1)
}

function isRoutingNumber(value: string): boolean {
  if (!/^\d{9}$/.test(value)) return false
  const sum = [...value].reduce(
    (total, digit, index) =>
      total + Number(digit) * ([3, 7, 1][index % 3] ?? 0),
    0
  )
  return sum > 0 && sum % 10 === 0
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const RANDOM_KEY = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MAX_EMAIL_LENGTH = 254

function isEmail(value: string): boolean {
  return value.length <= MAX_EMAIL_LENGTH && EMAIL.test(value)
}

function toPixKey(value: string): string {
  const key = value.trim()
  if (key.includes("@") || RANDOM_KEY.test(key)) return key.toLowerCase()
  return key.replace(/[\s().\/-]/g, "")
}

/** CPF, CNPJ, phone, email or random key. */
function isPixKey(value: string): boolean {
  return (
    /^(\d{11}|\d{14}|\+55\d{10,11})$/.test(value) ||
    isEmail(value) ||
    RANDOM_KEY.test(value)
  )
}

function withoutSeparators(value: string): string {
  return value.replace(/[\s-]/g, "")
}

/** Eight digits, with or without the country code. */
function toCostaRicanPhone(value: string): string {
  return withoutSeparators(value).replace(/^(\+|00)?506(?=\d{8}$)/, "")
}

const HOLDER: PaymentField = {
  name: "holder",
  example: "Jane Doe",
  label: "Account holder",
  hint: "The name exactly as the bank has it.",
  normalize: toPlainText,
  findProblem: (value) => findTextProblem(value, { min: 2, max: 70 }),
}

/** To add a method, add it here: the form, the API and the lists follow. docs/guides/setup.md §9. */
export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  {
    code: "SEPA",
    name: "SEPA transfer",
    currencies: ["EUR"],
    identifiedBy: "iban",
    fields: [
      HOLDER,
      {
        name: "iban",
        example: "DE89 3704 0044 0532 0130 00",
        label: "IBAN",
        normalize: (value) => withoutSeparators(value).toUpperCase(),
        findProblem: (value) =>
          isSepaIban(value) ? null : "Enter a valid IBAN of a SEPA country",
      },
    ],
  },
  {
    code: "ACH",
    name: "US bank transfer (ACH)",
    currencies: ["USD"],
    identifiedBy: "accountNumber",
    fields: [
      HOLDER,
      {
        name: "routingNumber",
        example: "021000021",
        label: "Routing number",
        inputMode: "numeric",
        normalize: withoutSeparators,
        findProblem: (value) =>
          isRoutingNumber(value)
            ? null
            : "Enter a valid 9-digit routing number",
      },
      {
        name: "accountNumber",
        example: "123456789",
        label: "Account number",
        inputMode: "numeric",
        normalize: withoutSeparators,
        findProblem: (value) =>
          /^\d{4,17}$/.test(value) ? null : "Enter 4 to 17 digits",
      },
    ],
  },
  {
    code: "PIX",
    name: "Pix",
    currencies: ["BRL"],
    identifiedBy: "key",
    fields: [
      HOLDER,
      {
        name: "key",
        example: "name@example.com",
        label: "Pix key",
        hint: "CPF, CNPJ, email, random key, or phone starting with +55.",
        normalize: toPixKey,
        findProblem: (value) =>
          isPixKey(value) ? null : "Enter a valid Pix key",
      },
    ],
  },
  {
    code: "SINPE_MOVIL",
    name: "SINPE Móvil",
    currencies: ["CRC"],
    identifiedBy: "phone",
    fields: [
      HOLDER,
      {
        name: "phone",
        example: "8888 8888",
        label: "Phone number",
        hint: "The Costa Rican mobile number registered in SINPE Móvil.",
        inputMode: "numeric",
        normalize: toCostaRicanPhone,
        findProblem: (value) =>
          /^[5-8]\d{7}$/.test(value)
            ? null
            : "Enter a valid 8-digit Costa Rican mobile number",
      },
    ],
  },
  {
    code: "WISE",
    name: "Wise",
    currencies: ["EUR", "USD"],
    identifiedBy: "email",
    fields: [
      HOLDER,
      {
        name: "email",
        example: "name@example.com",
        label: "Email of the Wise account",
        inputMode: "email",
        normalize: (value) => value.trim().toLowerCase(),
        findProblem: (value) =>
          isEmail(value) ? null : "Enter a valid email address",
      },
    ],
  },
]

export type PaymentDetails = Readonly<Record<string, string>>

export function isFiatCurrency(value: string): value is FiatCurrency {
  return FIAT_CURRENCIES.some(({ code }) => code === value)
}

export function findPaymentMethod(code: string): PaymentMethod | undefined {
  return PAYMENT_METHODS.find((method) => method.code === code)
}

export function paymentMethodsFor(currency: string): readonly PaymentMethod[] {
  return PAYMENT_METHODS.filter(({ currencies }) =>
    currencies.some((code) => code === currency)
  )
}

type DetailsResult =
  | { readonly details: PaymentDetails }
  | {
      /** `field` is null when the details as a whole are wrong. */
      readonly problems: ReadonlyArray<{
        readonly field: string | null
        readonly message: string
      }>
    }

/** Exactly the fields of the method, clean, or what is wrong with them. */
export function checkPaymentDetails(
  { fields }: PaymentMethod,
  input: Readonly<Record<string, string>>
): DetailsResult {
  const values = new Map(Object.entries(input))
  const entries = fields.map((field) => {
    const value = field.normalize(values.get(field.name) ?? "")
    return { field: field.name, value, message: field.findProblem(value) }
  })
  const problems = entries.flatMap(({ field, message }) =>
    message === null ? [] : [{ field, message }]
  )
  const names = fields.map(({ name }) => name)
  if ([...values.keys()].some((name) => !names.includes(name))) {
    return { problems: [{ field: null, message: "Unknown field" }] }
  }
  if (problems.length > 0) return { problems }

  return {
    details: Object.fromEntries(
      entries.map(({ field, value }) => [field, value])
    ),
  }
}

const HIDDEN = "••••"

/** Enough to recognize the account, never most of it. */
export function maskPaymentDetails(
  { identifiedBy }: PaymentMethod,
  details: PaymentDetails
): string {
  const value = details[identifiedBy] ?? ""
  const at = value.lastIndexOf("@")
  if (at > 0) return `${value.slice(0, 1)}${HIDDEN}${value.slice(at)}`

  const visible = Math.min(4, Math.floor(value.length / 3))
  return visible > 0 ? `${HIDDEN} ${value.slice(-visible)}` : HIDDEN
}

import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createSession } from "@/lib/auth/testing/sign-in"
import { db } from "@/lib/db"
import { createOffer } from "@/lib/db/testing/records"

import { POST as archive } from "./[id]/archive/route"
import { GET as read, PATCH as update } from "./[id]/route"
import { GET as list, POST as create } from "./route"

const IBAN = "DE89370400440532013000"
const SEPA = {
  methodCode: "SEPA",
  fiatCurrency: "EUR",
  label: "Savings",
  details: { holder: "Ana Pérez", iban: "de89 3704 0044 0532 0130 00" },
}

let owner: { userId: string; token: string }
let stranger: { userId: string; token: string }
let logged: string[]

async function newUser() {
  const { session, token } = await createSession()
  return { userId: session.userId, token }
}

beforeEach(async () => {
  logged = []
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
      logged.push(parts.map((part) => String(part)).join(" "))
    })
  }
  owner = await newUser()
  stranger = await newUser()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function request(token: string, method = "GET", body?: unknown) {
  return new NextRequest("http://localhost:3000/api/payment-accounts", {
    method,
    headers: {
      origin: "http://localhost:3000",
      cookie: `p2p_session=${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const none = { params: Promise.resolve({}) }
const at = (id: string) => ({ params: Promise.resolve({ id }) })

async function createAccount(body: object = SEPA): Promise<string> {
  const response = await create(request(owner.token, "POST", body), none)
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

async function listIds(token = owner.token): Promise<string[]> {
  const response = await list(request(token), none)
  const { accounts } = (await response.json()) as { accounts: { id: string }[] }
  return accounts.map(({ id }) => id)
}

function publishOffer(accountId: string, status: "ACTIVE" | "WITHDRAWN") {
  return createOffer({
    authorId: owner.userId,
    status,
    paymentMethods: {
      create: { methodCode: "SEPA", paymentAccountId: accountId },
    },
  })
}

describe("payment accounts", () => {
  it("lists the accounts of the owner, newest first, with the value masked", async () => {
    const first = await createAccount()
    const second = await createAccount({ ...SEPA, label: "Second" })

    const response = await list(request(owner.token), none)
    const text = await response.text()

    expect(JSON.parse(text)).toEqual({
      accounts: [
        expect.objectContaining({ id: second, label: "Second" }),
        {
          id: first,
          methodCode: "SEPA",
          fiatCurrency: "EUR",
          label: "Savings",
          maskedValue: "•••• 3000",
        },
      ],
    })
    expect(text).not.toContain(IBAN)
    expect(text).not.toContain("Ana")
    expect(await listIds(stranger.token)).toEqual([])
  })

  it("gives the full details only to the owner, and never to a cache", async () => {
    const id = await createAccount()

    const own = await read(request(owner.token), at(id))

    expect(own.headers.get("cache-control")).toBe("no-store")
    expect(await own.json()).toMatchObject({
      id,
      details: { holder: "Ana Pérez", iban: IBAN },
    })
  })

  it("stores the details encrypted for their owner", async () => {
    const id = await createAccount()
    const other = await create(request(stranger.token, "POST", SEPA), none)
    const { id: otherId } = (await other.json()) as { id: string }
    const stored = await db.paymentAccount.findUniqueOrThrow({ where: { id } })

    expect(JSON.stringify(stored)).not.toMatch(/DE89|3000|Ana/)

    // The encrypted text of one user does not open in the row of another.
    await db.paymentAccount.update({
      where: { id: otherId },
      data: { detailsCiphertext: stored.detailsCiphertext },
    })
    const response = await read(request(stranger.token), at(otherId))
    expect(response.status).toBe(500)
  })

  it("answers the same 404 for unknown, archived, malformed and foreign accounts", async () => {
    const foreign = await createAccount()
    const archived = await createAccount()
    await archive(request(owner.token, "POST"), at(archived))
    const changes = { label: "Mine", details: SEPA.details }
    const targets = [
      { token: stranger.token, id: foreign },
      { token: owner.token, id: archived },
      { token: owner.token, id: randomUUID() },
      { token: owner.token, id: "not-an-id" },
    ]

    for (const { token, id } of targets) {
      const responses = [
        await read(request(token), at(id)),
        await update(request(token, "PATCH", changes), at(id)),
        await archive(request(token, "POST"), at(id)),
      ]
      for (const response of responses) {
        expect(response.status).toBe(404)
        expect(await response.json()).toMatchObject({
          code: "PAYMENT_ACCOUNT_NOT_FOUND",
        })
      }
    }
    const kept = await db.paymentAccount.findUniqueOrThrow({
      where: { id: foreign },
    })
    expect(kept).toMatchObject({ label: "Savings", archivedAt: null })
  })

  it("changes the label and the details, and nothing else", async () => {
    const id = await createAccount()
    const response = await update(
      request(owner.token, "PATCH", {
        label: "  Main  ",
        details: { ...SEPA.details, iban: "ES91 2100 0418 4502 0005 1332" },
        methodCode: "PIX",
        fiatCurrency: "BRL",
      }),
      at(id)
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      id,
      methodCode: "SEPA",
      fiatCurrency: "EUR",
      label: "Main",
      maskedValue: "•••• 1332",
    })
  })

  it("rejects details that are not of the method, without repeating them", async () => {
    const bad = { ...SEPA, details: { holder: "Ana", iban: "DE00 1111 2222" } }
    const created = await create(request(owner.token, "POST", bad), none)
    const text = await created.text()

    expect(created.status).toBe(400)
    expect(text).toContain("VALIDATION_FAILED")
    expect(text + logged.join()).not.toMatch(/DE00|1111/)

    const id = await createAccount()
    const updated = await update(
      request(owner.token, "PATCH", {
        label: "Pix",
        details: { holder: "Ana", key: "ana@example.com" },
      }),
      at(id)
    )
    expect(updated.status).toBe(400)
  })

  it("archives an account once, keeping the row", async () => {
    const id = await createAccount()

    const response = await archive(request(owner.token, "POST"), at(id))

    expect(response.status).toBe(204)
    expect(await listIds()).toEqual([])
    const row = await db.paymentAccount.findUniqueOrThrow({ where: { id } })
    expect(row.archivedAt).toBeInstanceOf(Date)
  })

  it("does not archive an account of an active offer", async () => {
    const [busy, free] = [await createAccount(), await createAccount()]
    await publishOffer(busy, "ACTIVE")
    await publishOffer(free, "WITHDRAWN")

    const refused = await archive(request(owner.token, "POST"), at(busy))
    const accepted = await archive(request(owner.token, "POST"), at(free))

    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({
      code: "PAYMENT_ACCOUNT_IN_USE",
    })
    expect(accepted.status).toBe(204)
    expect(await listIds()).toEqual([busy])
  })

  it("records who did what, without the details or the label", async () => {
    const id = await createAccount()
    await update(
      request(owner.token, "PATCH", { label: "Main", details: SEPA.details }),
      at(id)
    )
    await archive(request(owner.token, "POST"), at(id))

    const entries = await db.auditLog.findMany({
      where: { entityId: id },
      orderBy: { createdAt: "asc" },
    })

    expect(entries.map(({ action }) => action)).toEqual([
      "paymentAccount.create",
      "paymentAccount.update",
      "paymentAccount.archive",
    ])
    for (const entry of entries) {
      expect(entry).toMatchObject({
        actorId: owner.userId,
        actorRole: null,
        entityType: "PaymentAccount",
        outcome: "SUCCESS",
      })
    }
    const written = JSON.stringify(entries) + logged.join()
    expect(logged.length).toBeGreaterThan(0)
    expect(written).not.toMatch(/DE89|0532|Ana|Savings|Main/)
  })
})

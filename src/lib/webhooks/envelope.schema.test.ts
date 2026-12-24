import { describe, expect, it } from "vitest"

import { inboxRowOf } from "./envelope.schema"

const HEADERS = { id: "evt_01", timestamp: "1800000000" }
const SIGNED_AT = new Date(1_800_000_000_000)
const TX = "a".repeat(64)
const CONTRACT = "CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3"

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt_01",
    type: "escrow.deposited",
    timestamp: "2026-12-24T10:00:00.000Z",
    data: {
      network: "testnet",
      contractId: CONTRACT,
      platformId: "platform_1",
      rawKind: "tw_fund",
      sourceType: "deposit",
      txHash: TX,
      ledgerSeq: 6416166,
      txIndex: 3,
      eventIndex: 1,
      escrow: { balance: 1.7340267, roles: { approver: "G…" } },
    },
    ...overrides,
  }
}

const rowOf = (body: Record<string, unknown>, headers = HEADERS) =>
  inboxRowOf(headers, body)?.row

function withData(changes: Record<string, unknown>) {
  const body = envelope()
  return { ...body, data: { ...body.data, ...changes } }
}

describe("inboxRowOf", () => {
  it("keeps the envelope fields of a known event", () => {
    expect(inboxRowOf(HEADERS, envelope())).toEqual({
      row: {
        id: "evt_01",
        type: "escrow.deposited",
        network: "testnet",
        contractId: CONTRACT,
        txHash: TX,
        ledgerSeq: BigInt(6416166),
        txIndex: 3,
        eventIndex: 1,
        occurredAt: new Date("2026-12-24T10:00:00.000Z"),
        ignored: null,
      },
      oddFields: [],
    })
  })

  it("never keeps data.escrow or any field outside the envelope (OD-T20)", () => {
    const row = rowOf(envelope())

    expect(
      JSON.stringify(row, (_key, value: unknown) =>
        typeof value === "bigint" ? String(value) : value
      )
    ).not.toMatch(/escrow"|balance|roles|platformId|rawKind|sourceType/)
  })

  it("accepts a null txHash and a timestamp with an offset", () => {
    const entry = inboxRowOf(HEADERS, {
      ...withData({ txHash: null }),
      timestamp: "2026-12-24T07:00:00-03:00",
    })

    expect(entry?.row.txHash).toBeNull()
    expect(entry?.row.occurredAt).toEqual(new Date("2026-12-24T10:00:00.000Z"))
    expect(entry?.row.ignored).toBeNull()
    expect(entry?.oddFields).toEqual([])
  })

  it("converts the numeric strings of the REST API and names them", () => {
    const entry = inboxRowOf(
      HEADERS,
      withData({ ledgerSeq: "6416166", txIndex: "3", eventIndex: "0" })
    )

    expect(entry?.row).toMatchObject({
      ledgerSeq: BigInt(6416166),
      txIndex: 3,
      eventIndex: 0,
      ignored: null,
    })
    expect(entry?.oddFields).toEqual(["ledgerSeq", "txIndex", "eventIndex"])
  })

  it.each([
    [
      "ledgerSeq",
      { ledgerSeq: "9223372036854775807" },
      BigInt("9223372036854775807"),
    ],
    ["txIndex", { txIndex: 2_147_483_647 }, 2_147_483_647],
    ["eventIndex", { eventIndex: 0 }, 0],
  ])("keeps %s at the edge of its column", (field, changes, expected) => {
    expect(rowOf(withData(changes))).toMatchObject({ [field]: expected })
  })

  it.each([
    [
      "ledgerSeq past 64 bits",
      { ledgerSeq: "9223372036854775808" },
      "ledgerSeq",
    ],
    ["ledgerSeq past a safe number", { ledgerSeq: 2 ** 53 }, "ledgerSeq"],
    ["txIndex past 32 bits", { txIndex: 2_147_483_648 }, "txIndex"],
    ["eventIndex past 32 bits", { eventIndex: "2147483648" }, "eventIndex"],
    ["a negative index", { txIndex: -1 }, "txIndex"],
    ["a fraction", { eventIndex: 1.5 }, "eventIndex"],
    ["a missing ledgerSeq", { ledgerSeq: undefined }, "ledgerSeq"],
    ["a hash that is not hex", { txHash: "NOT-A-HASH" }, "txHash"],
    ["a missing hash", { txHash: undefined }, "txHash"],
  ])(
    "still receives a known event with %s, storing it as null",
    (_, changes, field) => {
      const entry = inboxRowOf(HEADERS, withData(changes))

      expect(entry?.row).toMatchObject({ [field]: null, ignored: null })
      expect(entry?.oddFields).toEqual([field])
    }
  )

  it("lowercases an uppercase hash", () => {
    const entry = inboxRowOf(HEADERS, withData({ txHash: "A".repeat(64) }))

    expect(entry?.row.txHash).toBe(TX)
    expect(entry?.oddFields).toEqual(["txHash"])
  })

  it("falls back to the signed time when the timestamp is unusable", () => {
    const entry = inboxRowOf(HEADERS, { ...envelope(), timestamp: 1800000000 })

    expect(entry?.row).toMatchObject({ occurredAt: SIGNED_AT, ignored: null })
    expect(entry?.oddFields).toEqual(["timestamp"])
  })

  it("marks an unknown type, keeping its fields", () => {
    const row = rowOf(envelope({ type: "escrow.renamed" }))

    expect(row).toMatchObject({
      type: "escrow.renamed",
      contractId: CONTRACT,
      ignored: "UNKNOWN_TYPE",
    })
  })

  it("keys the row by the signed id when the body says another", () => {
    expect(rowOf(envelope({ id: "evt_other" }))).toMatchObject({
      id: "evt_01",
      ignored: "ID_MISMATCH",
    })
  })

  it("stores an unexpected shape with safe values for the required columns", () => {
    expect(inboxRowOf(HEADERS, { hello: "world", data: [1, 2] })).toEqual({
      row: {
        id: "evt_01",
        type: "unknown",
        network: "unknown",
        contractId: null,
        txHash: null,
        ledgerSeq: null,
        txIndex: null,
        eventIndex: null,
        occurredAt: SIGNED_AT,
        ignored: "UNEXPECTED_SHAPE",
      },
      oddFields: [
        "ledgerSeq",
        "txIndex",
        "eventIndex",
        "txHash",
        "timestamp",
        "id",
      ],
    })
  })

  it.each([
    ["type", { type: "x".repeat(65) }, {}],
    ["type", { type: 7 }, {}],
    ["network", {}, { network: "a-network-name-too-long" }],
    ["contractId", {}, { contractId: undefined }],
    ["contractId", {}, { contractId: "C".repeat(57) }],
  ])("is an unexpected shape without a usable %s", (_, top, data) => {
    const body = { ...withData(data), ...top }

    expect(rowOf(body)?.ignored).toBe("UNEXPECTED_SHAPE")
  })

  it("never keeps a NUL character, which PostgreSQL refuses", () => {
    const row = rowOf({
      ...withData({ network: "test\u0000net" }),
      type: "escrow.\u0000deposited",
    })

    expect(row).toMatchObject({
      type: "unknown",
      network: "unknown",
      ignored: "UNEXPECTED_SHAPE",
    })
  })

  it("cannot store a signed id longer than its column", () => {
    expect(
      inboxRowOf({ ...HEADERS, id: "e".repeat(81) }, envelope())
    ).toBeNull()
  })
})

import { describe, expect, it } from "vitest"

import released from "@/lib/trustless-work/fixtures/escrow-detail-released.json"
import spike from "@/lib/trustless-work/fixtures/escrow-events.json"

import { actionsOf, type EscrowEventRow } from "./escrow-events"

const rows = (events: readonly Record<string, unknown>[]): EscrowEventRow[] =>
  events.map((event) => ({
    ...(event as unknown as EscrowEventRow),
    ledgerSeq: Number(event.ledgerSeq),
  }))

describe("actionsOf: one action per transaction (T046)", () => {
  it("judges the T008 approve and release of one transaction as one release, signed by the seller", () => {
    const actions = actionsOf(rows(released.events))

    expect(actions.map(({ effect }) => effect)).toEqual([
      "DEPOSIT",
      "APPROVE_AND_RELEASE",
      "WITHDRAW_EXCESS",
    ])
    const release = actions[1]
    expect(release).toMatchObject({
      kinds: ["tw_ms_approve", "tw_release"],
      signerAddress: "GDZSKLQBZ7MU3VOBM4HQ6KXLNCYL7DGF3GYES4CZ2W3BKHZGPK4V576H",
      ledgerSeq: 6416168,
    })
  })

  it("reads the withdraw's signer from the dispute resolver the contract authenticated", () => {
    const withdraw = actionsOf(rows(released.events)).at(-1)

    expect(withdraw?.signerAddress).toBe(
      "GDJSTKZQHENQ3NIR74KKZ666WVHRZXG2XFANKAWUL3VGRFTEEJ6PYGPJ"
    )
  })

  it("names each kind of the T014 spike and leaves the deploy out", () => {
    const actions = actionsOf(rows(spike.data))

    expect(
      actions.map(({ effect, signerAddress }) => [effect, signerAddress])
    ).toEqual([
      ["DEPOSIT", spike.data[1].payload.funder],
      ["MARK_PAID", spike.data[2].payload.serviceProvider],
      ["DISPUTE", spike.data[3].payload.signer],
      ["RESOLVE_DISPUTE", spike.data[4].payload.disputeResolver],
    ])
  })

  it("keeps a kind it does not know, with no effect and no guessed signer", () => {
    const [unknown] = actionsOf([
      {
        kind: "tw_ttl_bump",
        actor: null,
        txHash: "a".repeat(64),
        ledgerSeq: 9,
        ledgerClosedAt: "2026-12-24T09:28:29.000Z",
        payload: { by: "GSOMEONE" },
      },
    ])

    expect(unknown).toMatchObject({
      effect: null,
      signerAddress: null,
      unknownKinds: ["tw_ttl_bump"],
    })
  })

  it("orders the actions by ledger, whatever order the rows came in", () => {
    const actions = actionsOf(rows([...released.events].reverse()))

    expect(actions.map(({ ledgerSeq }) => ledgerSeq)).toEqual(
      [...actions.map(({ ledgerSeq }) => ledgerSeq)].sort((a, b) => a - b)
    )
    expect(actions.map(({ effect }) => effect)).toEqual([
      "DEPOSIT",
      "APPROVE_AND_RELEASE",
      "WITHDRAW_EXCESS",
    ])
  })
})

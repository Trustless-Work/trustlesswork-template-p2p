import type { OutsideEffect } from "./outside-action"

/** One row of the Trustless Work events read, as far as judging it goes (research.md §4). */
export interface EscrowEventRow {
  readonly kind: string
  readonly actor: string | null
  readonly txHash: string
  readonly ledgerSeq: number
  readonly ledgerClosedAt: string
  readonly payload: Readonly<Record<string, unknown>>
}

/**
 * Each kind seen on testnet (T014, T008), the effect it names and where its signer is. The order is
 * the precedence inside one transaction: `tw_ms_approve` + `tw_release` is one release.
 * `tw_init` has no entry: it is the deploy of the escrow, always the order's own transaction.
 */
const KINDS: readonly {
  readonly kind: string
  readonly effect: OutsideEffect
  readonly signerField: string
}[] = [
  {
    kind: "tw_release",
    effect: "APPROVE_AND_RELEASE",
    signerField: "releaseSigner",
  },
  {
    kind: "tw_disp_resolve",
    effect: "RESOLVE_DISPUTE",
    signerField: "disputeResolver",
  },
  // The contract authenticates the dispute resolver who withdraws: the payload names them.
  {
    kind: "tw_withdraw",
    effect: "WITHDRAW_EXCESS",
    signerField: "disputeResolver",
  },
  { kind: "tw_update", effect: "ESCROW_CHANGED", signerField: "admin" },
  { kind: "tw_ms_manage", effect: "ESCROW_CHANGED", signerField: "admin" },
  { kind: "tw_dispute", effect: "DISPUTE", signerField: "signer" },
  { kind: "tw_ms_change", effect: "MARK_PAID", signerField: "serviceProvider" },
  { kind: "tw_ms_approve", effect: "APPROVAL", signerField: "approver" },
  { kind: "tw_fund", effect: "DEPOSIT", signerField: "funder" },
]

const DEPLOY_KIND = "tw_init"

/** The events of one transaction, judged as one action. */
export interface ChainAction {
  readonly txHash: string
  readonly kinds: readonly string[]
  readonly ledgerSeq: number
  readonly closedAt: Date
  /** Null when no kind is known: `unknown` lists them. */
  readonly effect: OutsideEffect | null
  /** From the payload field of the effect's kind (`actor` came null on every live row). */
  readonly signerAddress: string | null
  readonly unknownKinds: readonly string[]
}

function signerIn(event: EscrowEventRow, field: string): string | null {
  if (event.actor) return event.actor
  const value = event.payload[field]
  return typeof value === "string" && value.length > 0 ? value : null
}

/**
 * Groups the rows by transaction, oldest first, and names each transaction's effect by the
 * precedence of `KINDS`. A transaction made only of the deploy is left out.
 */
export function actionsOf(events: readonly EscrowEventRow[]): ChainAction[] {
  const byHash = new Map<string, EscrowEventRow[]>()
  for (const event of events) {
    const group = byHash.get(event.txHash)
    if (group) {
      if (!group.some(({ kind }) => kind === event.kind)) group.push(event)
    } else {
      byHash.set(event.txHash, [event])
    }
  }
  const actions: ChainAction[] = []
  for (const [txHash, group] of byHash) {
    const kinds = group.map(({ kind }) => kind)
    const unknownKinds = kinds.filter(
      (kind) =>
        kind !== DEPLOY_KIND && !KINDS.some((known) => known.kind === kind)
    )
    const known = KINDS.find(({ kind }) => kinds.includes(kind))
    if (!known && unknownKinds.length === 0) continue
    const main = known && group.find(({ kind }) => kind === known.kind)
    const first = group[0]
    actions.push({
      txHash,
      kinds,
      ledgerSeq: Math.min(...group.map(({ ledgerSeq }) => ledgerSeq)),
      closedAt: new Date(first.ledgerClosedAt),
      effect: known?.effect ?? null,
      signerAddress: main ? signerIn(main, known.signerField) : null,
      unknownKinds,
    })
  }
  return actions.sort((a, b) => a.ledgerSeq - b.ledgerSeq)
}

import type { z } from "zod"

import type { LandedCall } from "@/domain/outside-action"
import { http, HttpError } from "@/lib/http"

import {
  friendbotResponseSchema,
  horizonAccountSchema,
  type HorizonEffect,
  horizonEffectsPageSchema,
  horizonLandedTransactionSchema,
  horizonRootSchema,
  horizonTransactionSchema,
  horizonTransactionSourceSchema,
  rpcGetTransactionSchema,
} from "./schemas/horizon.schema"
import { type NetworkSighting, readInvocation } from "./stellar-transaction"
import type { EscrowAsset, WalletReadiness } from "@/types"

const HORIZON_URL = "https://horizon-testnet.stellar.org"
const FRIENDBOT_URL = "https://friendbot.stellar.org"
const RPC_URL = "https://soroban-testnet.stellar.org"
const TIMEOUT_MS = 10_000
const EFFECTS_PAGE = 200
/** A Stellar transaction has a bounded number of operations: more pages means a broken answer. */
const MAX_EFFECTS_PAGES = 20
const NO_ACCOUNT: WalletReadiness = {
  exists: false,
  xlm: "0",
  hasTrustline: false,
  assetBalance: "0",
}

export async function readWallet(
  address: string,
  asset: EscrowAsset,
  signal?: AbortSignal
): Promise<WalletReadiness> {
  let account: unknown
  try {
    account = await http.get(`${HORIZON_URL}/accounts/${address}`, { signal })
  } catch (error) {
    if (error instanceof HttpError && error.kind === "not_found") {
      return NO_ACCOUNT
    }
    throw error
  }

  const { balances } = horizonAccountSchema.parse(account)
  const native = balances.find(({ asset_type }) => asset_type === "native")
  const line = balances.find(
    ({ asset_code, asset_issuer }) =>
      asset_code === asset.code && asset_issuer === asset.issuer
  )

  return {
    exists: true,
    xlm: native?.balance ?? "0",
    hasTrustline: line !== undefined,
    assetBalance: line?.balance ?? "0",
  }
}

/** Asks for testnet XLM. Returns the transaction, or null when the account was already funded. */
export async function fundWithFriendbot(
  address: string
): Promise<string | null> {
  try {
    const response = await http.get(`${FRIENDBOT_URL}/?addr=${address}`)
    return friendbotResponseSchema.parse(response).hash
  } catch (error) {
    if (error instanceof HttpError && error.kind === "validation") return null
    throw error
  }
}

/**
 * What the network says about a hash (research §2): one Stellar RPC `getTransaction`, whose single
 * answer carries the status and the window of the node. Horizon only when `since` is older than
 * that window. Throws when the network cannot be read: the caller keeps the transaction as it is.
 */
export async function findTransaction(
  hash: string,
  since: Date
): Promise<NetworkSighting> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const answer = await http.post(
    RPC_URL,
    { jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } },
    { signal }
  )
  const { result } = rpcGetTransactionSchema.parse(answer)
  const isFound = result.status !== "NOT_FOUND"

  if (isFound || result.oldestLedgerCloseTime.getTime() <= since.getTime()) {
    return {
      source: "rpc",
      status: result.status,
      ledger: isFound ? (result.ledger ?? null) : null,
      closedAt: isFound ? (result.createdAt ?? null) : null,
      latestLedgerCloseTime: result.latestLedgerCloseTime,
      oldestLedgerCloseTime: result.oldestLedgerCloseTime,
    }
  }

  // The root first: a transaction missing from a node that has a later ledger never landed.
  const root = horizonRootSchema.parse(await http.get(HORIZON_URL, { signal }))
  let found: z.output<typeof horizonTransactionSchema> | null = null
  try {
    found = horizonTransactionSchema.parse(
      await http.get(`${HORIZON_URL}/transactions/${hash}`, { signal })
    )
  } catch (error) {
    if (!(error instanceof HttpError && error.kind === "not_found")) throw error
  }
  return {
    source: "horizon",
    found: found && {
      successful: found.successful,
      ledger: found.ledger,
      closedAt: found.created_at,
    },
    latestLedgerCloseTime: root.history_latest_ledger_closed_at,
  }
}

/**
 * The source account of a landed transaction: the account that signed and paid for it. Used only for
 * an escrow event whose payload names no signer. Throws when Horizon cannot be read or has not
 * ingested it yet (404): the caller tries again.
 */
export async function readTransactionSource(hash: string): Promise<string> {
  const answer = await http.get(`${HORIZON_URL}/transactions/${hash}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  return horizonTransactionSourceSchema.parse(answer).source_account
}

/** A landed transaction, decoded, and where it sits in the order the network applied them. */
export interface LandedTransaction extends LandedCall {
  readonly ledger: number
  /** 1 for the first transaction the ledger applied: orders steps that share a ledger. */
  readonly applicationOrder: number
}

/** Bits 12–31 of a TOID (SEP-35): the transaction's application order in its ledger. */
function applicationOrderOf(pagingToken: string): number {
  return Number((BigInt(pagingToken) >> BigInt(12)) & BigInt(0xfffff))
}

/**
 * A transaction known to have landed (an escrow event named it), decoded from its envelope
 * (research §3, FR-033): Stellar RPC `getTransaction`; past the node's window (about 7 days),
 * Horizon, which keeps every transaction. Throws when neither shows it yet or the network cannot be
 * read: the caller keeps the step as "not yet".
 */
export async function readLandedInvocation(
  hash: string
): Promise<LandedTransaction> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const answer = await http.post(
    RPC_URL,
    { jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } },
    { signal }
  )
  const { result } = rpcGetTransactionSchema.parse(answer)
  const { status, ledger, applicationOrder, envelopeXdr } = result
  if (
    status !== "NOT_FOUND" &&
    ledger !== undefined &&
    applicationOrder !== undefined &&
    envelopeXdr !== undefined
  ) {
    return {
      successful: status === "SUCCESS",
      ledger,
      applicationOrder,
      call: readInvocation(envelopeXdr),
    }
  }

  const found = horizonLandedTransactionSchema.parse(
    await http.get(`${HORIZON_URL}/transactions/${hash}`, { signal })
  )
  return {
    successful: found.successful,
    ledger: found.ledger,
    applicationOrder: applicationOrderOf(found.paging_token),
    call: readInvocation(found.envelope_xdr),
  }
}

/**
 * Every effect of a transaction, oldest first (research §3): credits and debits with exact amounts.
 * Throws when Horizon cannot be read, has not ingested it yet (404) or answers more pages than a
 * transaction can have: the caller keeps the transaction as it is and tries again.
 */
export async function readTransactionEffects(
  hash: string
): Promise<HorizonEffect[]> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const effects: HorizonEffect[] = []
  let cursor = ""
  for (let page = 0; page < MAX_EFFECTS_PAGES; page += 1) {
    const answer = await http.get(
      `${HORIZON_URL}/transactions/${hash}/effects?order=asc&limit=${EFFECTS_PAGE}` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""),
      { signal }
    )
    const { records } = horizonEffectsPageSchema.parse(answer)._embedded
    effects.push(...records)
    const last = records.at(-1)
    if (records.length < EFFECTS_PAGE || !last) return effects
    cursor = last.paging_token
  }
  throw new Error("Horizon answered more effect pages than a transaction has")
}

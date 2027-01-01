import {
  Account,
  Address,
  BASE_FEE,
  nativeToScVal,
  Networks,
  Operation,
  scValToNative,
  StrKey,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk"

import {
  type EscrowConfig,
  MILESTONE_STATUS_PAID,
  TRUSTLESS_WORK_FEE_ADDRESS,
} from "@/domain/escrow-config"
import { calculateSettlement, compareAmounts, sumAmounts } from "@/domain/money"
import { readInvocation } from "@/lib/stellar-transaction"
import { noteCall } from "@/lib/trustless-work/call-meter"
import { EscrowServiceError } from "@/lib/trustless-work/errors"
import type { DecimalAmount } from "@/types"

/**
 * A fake Stellar network and Trustless Work for the settlement's db tests: escrows with a balance
 * and their dispute flags, builds that refuse what the contract refuses (research §5), sends that
 * land (or fail with `#17` when the balance changed), and hash lookups and Horizon effects from
 * what landed. Every Trustless Work call is counted. Measured behaviour only; nothing invented.
 */
export interface FakeEscrow {
  balance: DecimalAmount
  isDisputed: boolean
  resolved: boolean
  released: boolean
  readonly seller: string
  readonly platform: string
  readonly asset: { readonly code: string; readonly issuer: string }
  readonly fees: {
    readonly protocolFeePercent: string
    readonly platformFeePercent: string
  }
  /**
   * The deployed escrow (escrow-integration §3), for the deposit checks, the notice and the
   * release: with it the chain reads are complete, deposits and events are kept.
   */
  readonly config?: EscrowConfig & { readonly buyer: string }
  milestoneStatus?: string
  approvedBy?: string[]
  deposits?: FakeDeposit[]
  events?: FakeEvent[]
}

interface FakeDeposit {
  readonly fromAddress: string
  readonly amount: DecimalAmount
  readonly txHash: string
  readonly ledgerSeq: number
  readonly ledgerClosedAt: string
  readonly assetInfo: { readonly contractId: string }
}

/** A row of the read-model's events (T014): `actor` null, the signer in `payload`. */
export interface FakeEvent {
  readonly kind: string
  readonly actor: null
  readonly ledgerSeq: number
  readonly txHash: string
  readonly ledgerClosedAt: string
  readonly payload: Record<string, unknown>
}

interface Landed {
  readonly fn: string
  readonly contractId: string
  readonly status: "SUCCESS" | "FAILED"
  readonly ledger: number
  readonly closedAt: Date
  readonly effects: readonly Record<string, unknown>[]
  readonly envelope?: string
}

export const chain = {
  escrows: new Map<string, FakeEscrow>(),
  landed: new Map<string, Landed>(),
  calls: [] as string[],
  sequence: 30_000,
  ledger: 6_600_000,
  /** Lands the next send and then throws, as a process killed before the row is updated. */
  crashAfterLanding: false,
  /** Hashes the killed process never looked up: RPC shows them once `reveal()` runs. */
  unseen: new Set<string>(),
  /** Throws on the next send before the network sees it, as a process killed after the claim. */
  crashBeforeSend: false,
  /** The node's last closed ledger: past a `maxTime`, an unseen transaction can never land. */
  nodeTime: null as Date | null,
  /** Runs right after the next build, before its send (a balance changed meanwhile, T025). */
  afterBuild: null as (() => void) | null,
  /** The read-model lags: events from this ledger on are not shown yet. */
  indexedUpTo: null as number | null,
  /** The close time of the ledgers that land from now on; null: `now`. */
  closeTime: null as Date | null,
  /** The network's clock (builds' time bounds, close times); null: the real clock. */
  now: null as Date | null,
  /** The next transaction lands `FAILED` (the contract refuses it), whatever it is. */
  refuseNext: false,
}

export function resetChain(): void {
  chain.escrows.clear()
  chain.landed.clear()
  chain.calls.length = 0
  chain.crashAfterLanding = false
  chain.unseen.clear()
  chain.crashBeforeSend = false
  chain.nodeTime = null
  chain.afterBuild = null
  chain.indexedUpTo = null
  chain.closeTime = null
  chain.now = null
  chain.refuseNext = false
}

/** One Trustless Work call: counted here and on the scheduler's meter. */
function note(name: string): void {
  chain.calls.push(name)
  noteCall()
}

function afterBuild(): void {
  const hook = chain.afterBuild
  chain.afterBuild = null
  hook?.()
}

const ZERO = "0.0000000" as DecimalAmount

function rejected(operation: string, status: number, code: string) {
  return new EscrowServiceError({
    kind: "rejected",
    operation: operation as never,
    status,
    code,
    traceId: "fake-trace",
  })
}

function escrowOf(contractId: string, operation: string): FakeEscrow {
  const escrow = chain.escrows.get(contractId)
  if (!escrow) throw rejected(operation, 404, "ESCROW_NOT_FOUND")
  return escrow
}

function built(
  source: string,
  contractId: string,
  fn: string,
  args: xdr.ScVal[]
): string {
  chain.sequence += 1
  return new TransactionBuilder(new Account(source, String(chain.sequence)), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: fn,
        args,
      })
    )
    .setTimebounds(
      0,
      Math.floor((chain.now ?? new Date()).getTime() / 1000) + 300
    )
    .build()
    .toXDR()
}

const stroops = (amount: string) => BigInt(amount.replace(".", ""))
const toAmount = (units: bigint) => {
  const digits = units.toString().padStart(8, "0")
  return `${digits.slice(0, -7)}.${digits.slice(-7)}` as DecimalAmount
}

function distributionMap(distributions: { address: string; amount: string }[]) {
  return xdr.ScVal.scvMap(
    distributions.map(
      ({ address, amount }) =>
        new xdr.ScMapEntry({
          key: new Address(address).toScVal(),
          val: nativeToScVal(stroops(amount), { type: "i128" }),
        })
    )
  )
}

function credit(
  escrow: FakeEscrow,
  account: string,
  amount: DecimalAmount,
  index: number
) {
  return {
    type: "account_credited",
    paging_token: `${chain.ledger}-${index}`,
    account,
    amount,
    asset_type: "credit_alphanum4",
    asset_code: escrow.asset.code,
    asset_issuer: escrow.asset.issuer,
    created_at: new Date(),
  }
}

/** What a resolve or withdraw of the whole balance pays (research §3): fees down, the rest. */
function payout(escrow: FakeEscrow): Record<string, unknown>[] {
  const { protocolFee, platformFee, net } = calculateSettlement(
    escrow.balance,
    escrow.fees
  )
  return [
    credit(escrow, TRUSTLESS_WORK_FEE_ADDRESS, protocolFee, 1),
    credit(escrow, escrow.platform, platformFee, 2),
    credit(escrow, escrow.seller, net, 3),
  ]
}

function land(
  hash: string,
  landed: Omit<Landed, "ledger" | "closedAt">,
  closedAt = chain.closeTime ?? chain.now ?? new Date()
) {
  chain.ledger += 1
  chain.landed.set(hash, { ...landed, ledger: chain.ledger, closedAt })
}

/** The read-model's row of a landed step of the escrow (T014 shapes). */
function recordEvent(
  escrow: FakeEscrow,
  hash: string,
  kind: string,
  payload: Record<string, unknown>
) {
  const landed = chain.landed.get(hash)
  if (!escrow.config || !landed) return
  escrow.events ??= []
  escrow.events.push({
    kind,
    actor: null,
    ledgerSeq: landed.ledger,
    txHash: hash,
    ledgerClosedAt: landed.closedAt.toISOString(),
    payload,
  })
}

/** What the signed transaction asks, decoded. */
function decode(signedXdr: string) {
  const envelope = TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET)
  const operation = envelope.operations[0] as Operation.InvokeHostFunction
  const call = operation.func.invokeContract()
  return {
    hash: envelope.hash().toString("hex"),
    fn: call.functionName().toString(),
    contractId: StrKey.encodeContract(
      Buffer.from(call.contractAddress().contractId() as unknown as Buffer)
    ),
    args: call.args().map((arg) => scValToNative(arg) as unknown),
  }
}

/**
 * What the network does with a transaction (sync): lands it, as the contract would, or lands it
 * `FAILED` and throws (contract error `#17` and the like) with the escrow unchanged.
 */
function apply(signedXdr: string): string {
  const { hash, fn, contractId, args } = decode(signedXdr)
  if (chain.landed.has(hash)) return hash
  const escrow = escrowOf(contractId, "sendTransaction")
  const source = String(args[0])
  if (chain.refuseNext) {
    chain.refuseNext = false
    land(hash, {
      fn,
      contractId,
      status: "FAILED",
      effects: [],
      envelope: signedXdr,
    })
    throw rejected("sendTransaction", 422, "STELLAR_TX_OPERATION_FAILED")
  }
  if (fn === "dispute_escrow") {
    if (escrow.released || escrow.isDisputed || escrow.resolved) {
      // The contract refuses it: lands as FAILED, the escrow unchanged.
      land(hash, {
        fn,
        contractId,
        status: "FAILED",
        effects: [],
        envelope: signedXdr,
      })
      throw rejected("sendTransaction", 422, "STELLAR_TX_OPERATION_FAILED")
    }
    escrow.isDisputed = true
    land(hash, {
      fn,
      contractId,
      status: "SUCCESS",
      effects: [],
      envelope: signedXdr,
    })
    recordEvent(escrow, hash, "tw_dispute", { signer: source, reason: args[1] })
  } else if (fn === "fund_escrow") {
    const amount = toAmount(args[1] as bigint)
    land(hash, {
      fn,
      contractId,
      status: "SUCCESS",
      effects: [],
      envelope: signedXdr,
    })
    addDeposit(escrow, source, amount, hash)
    recordEvent(escrow, hash, "tw_fund", { funder: source, amount })
  } else if (fn === "change_milestone_status") {
    const refused = escrow.isDisputed || escrow.released || escrow.resolved
    land(hash, {
      fn,
      contractId,
      status: refused ? "FAILED" : "SUCCESS",
      effects: [],
      envelope: signedXdr,
    })
    if (refused)
      throw rejected("sendTransaction", 422, "STELLAR_TX_OPERATION_FAILED")
    escrow.milestoneStatus = MILESTONE_STATUS_PAID
    recordEvent(escrow, hash, "tw_ms_change", {
      serviceProvider: String(args[1]),
    })
  } else if (fn === "approve_and_release_milestones") {
    if (escrow.isDisputed || escrow.released || !escrow.config) {
      land(hash, {
        fn,
        contractId,
        status: "FAILED",
        effects: [],
        envelope: signedXdr,
      })
      throw rejected("sendTransaction", 422, "STELLAR_TX_OPERATION_FAILED")
    }
    const paid = calculateSettlement(escrow.config.amount, escrow.fees)
    const effects = [
      credit(escrow, TRUSTLESS_WORK_FEE_ADDRESS, paid.protocolFee, 1),
      credit(escrow, escrow.platform, paid.platformFee, 2),
      credit(escrow, escrow.config.buyer, paid.net, 3),
    ]
    escrow.balance = subtract(escrow.balance, escrow.config.amount)
    escrow.released = true
    escrow.approvedBy = [source]
    land(hash, {
      fn,
      contractId,
      status: "SUCCESS",
      effects,
      envelope: signedXdr,
    })
    recordEvent(escrow, hash, "tw_ms_approve", { approver: source })
    recordEvent(escrow, hash, "tw_release", { releaseSigner: source })
  } else {
    const map = args[2] as Record<string, bigint>
    const asked = sumAmounts(Object.values(map).map(toAmount))
    const canPay =
      fn === "resolve_dispute" ? escrow.isDisputed : escrow.resolved
    if (!canPay || compareAmounts(asked, escrow.balance) !== 0) {
      // Contract error #17: lands as FAILED, the escrow unchanged (research §5).
      land(hash, {
        fn,
        contractId,
        status: "FAILED",
        effects: [],
        envelope: signedXdr,
      })
      throw rejected("sendTransaction", 422, "STELLAR_TX_OPERATION_FAILED")
    }
    const effects = payout(escrow)
    escrow.balance = ZERO
    if (fn === "resolve_dispute") {
      escrow.isDisputed = false
      escrow.resolved = true
    }
    land(hash, {
      fn,
      contractId,
      status: "SUCCESS",
      effects,
      envelope: signedXdr,
    })
    recordEvent(
      escrow,
      hash,
      fn === "resolve_dispute" ? "tw_disp_resolve" : "tw_withdraw",
      { disputeResolver: source }
    )
  }
  return hash
}

export const tw = {
  buildDispute: async ({
    contractId,
    signer,
    reason,
  }: {
    contractId: string
    signer: string
    reason: string
  }) => {
    note("buildDispute")
    const escrow = escrowOf(contractId, "buildDispute")
    if (escrow.resolved)
      throw rejected("buildDispute", 409, "ESCROW_ALREADY_RESOLVED")
    if (escrow.isDisputed) {
      throw rejected("buildDispute", 409, "ESCROW_ALREADY_IN_DISPUTE")
    }
    afterBuild()
    return {
      unsignedXdr: built(signer, contractId, "dispute_escrow", [
        new Address(signer).toScVal(),
        nativeToScVal(reason, { type: "string" }),
      ]),
    }
  },
  buildResolveDispute: async ({
    contractId,
    disputeResolver,
    distributions,
  }: {
    contractId: string
    disputeResolver: string
    distributions: { address: string; amount: string }[]
  }) => {
    note("buildResolveDispute")
    const escrow = escrowOf(contractId, "buildResolveDispute")
    if (!escrow.isDisputed) {
      throw rejected("buildResolveDispute", 409, "ESCROW_NOT_IN_DISPUTE")
    }
    afterBuild()
    return {
      unsignedXdr: built(disputeResolver, contractId, "resolve_dispute", [
        new Address(disputeResolver).toScVal(),
        new Address(TRUSTLESS_WORK_FEE_ADDRESS).toScVal(),
        distributionMap(distributions),
      ]),
    }
  },
  buildWithdrawRemainingFunds: async ({
    contractId,
    signer,
    distributions,
  }: {
    contractId: string
    signer: string
    distributions: { address: string; amount: string }[]
  }) => {
    note("buildWithdrawRemainingFunds")
    escrowOf(contractId, "buildWithdrawRemainingFunds")
    return {
      unsignedXdr: built(signer, contractId, "withdraw_remaining_funds", [
        new Address(signer).toScVal(),
        new Address(TRUSTLESS_WORK_FEE_ADDRESS).toScVal(),
        distributionMap(distributions),
      ]),
    }
  },
  sendTransaction: async (signedXdr: string) => {
    note("sendTransaction")
    if (chain.crashBeforeSend) {
      chain.crashBeforeSend = false
      throw new Error("killed before the send")
    }
    const hash = apply(signedXdr)
    if (chain.crashAfterLanding) {
      chain.crashAfterLanding = false
      // The process died here: nothing it would run next (the failed send's lookup) ever runs.
      chain.unseen.add(hash)
      throw new Error("killed after the network took it")
    }
    return { result: "submitted", txHash: hash, ledger: chain.ledger }
  },
  readOnChainEscrow: async (contractId: string) => {
    note("readOnChainEscrow")
    const escrow = escrowOf(contractId, "readOnChainEscrow")
    const state = {
      dispute: { isDisputed: escrow.isDisputed, resolved: escrow.resolved },
      released: escrow.released,
    }
    const { config } = escrow
    if (!config) return state
    return {
      ...state,
      contractId,
      engagementId: config.engagementId,
      amount: config.amount,
      platformFee: Number(config.platformFee),
      trustline: { address: config.trustline.contractId },
      roles: config.roles,
      milestones: config.milestones.map((milestone) => ({
        description: milestone.description,
        status: escrow.milestoneStatus ?? "pending",
        approvals: {
          target: milestone.approvalsTarget,
          approvalCount: escrow.approvedBy?.length ?? 0,
          approvedBy: escrow.approvedBy ?? [],
        },
      })),
    }
  },
  readEscrow: async (contractId: string) => {
    note("readEscrow")
    const escrow = escrowOf(contractId, "readEscrow")
    const { config } = escrow
    if (!config) throw rejected("readEscrow", 404, "ESCROW_NOT_FOUND")
    return {
      escrow: {
        contractId,
        type: "single-release",
        contractVersion: "v2",
        status: "active",
        anomalies: [],
        amount: config.amount,
        balance: escrow.balance,
        asset: { contractId: config.trustline.contractId, decimals: 7 },
        lastLedgerSeq:
          chain.indexedUpTo === null ? chain.ledger : chain.indexedUpTo - 1,
        snapshot: { engagementId: config.engagementId },
      },
      deposits: [],
      depositsHasMore: false,
      depositsTotal: 0,
    }
  },
  readEscrowDeposits: async (contractId: string) => {
    note("readEscrowDeposits")
    const escrow = escrowOf(contractId, "readEscrowDeposits")
    const shown = (escrow.deposits ?? []).filter(
      ({ ledgerSeq }) =>
        chain.indexedUpTo === null || ledgerSeq < chain.indexedUpTo
    )
    return { data: [...shown].reverse(), hasMore: false, nextCursor: null }
  },
  readEscrowEvents: async (contractId: string) => {
    note("readEscrowEvents")
    const escrow = escrowOf(contractId, "readEscrowEvents")
    const shown = (escrow.events ?? []).filter(
      ({ ledgerSeq }) =>
        chain.indexedUpTo === null || ledgerSeq < chain.indexedUpTo
    )
    return { data: shown, hasMore: false, nextCursor: null }
  },
  readOnChainBalance: async (contractId: string) => {
    note("readOnChainBalance")
    return escrowOf(contractId, "readOnChainBalance").balance
  },
}

function subtract(a: DecimalAmount, b: DecimalAmount): DecimalAmount {
  return toAmount(stroops(a) - stroops(b))
}

function addDeposit(
  escrow: FakeEscrow,
  from: string,
  amount: DecimalAmount,
  hash: string
) {
  escrow.balance = sumAmounts([escrow.balance, amount])
  const landed = chain.landed.get(hash)
  if (!escrow.config || !landed) return
  escrow.deposits ??= []
  escrow.deposits.push({
    fromAddress: from,
    amount,
    txHash: hash,
    ledgerSeq: landed.ledger,
    ledgerClosedAt: landed.closedAt.toISOString(),
    assetInfo: { contractId: escrow.config.trustline.contractId },
  })
}

/** Anyone sends the asset to the escrow (no Trustless Work call). */
export function deposit(
  contractId: string,
  amount: string,
  from = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"
): string {
  const escrow = escrowOf(contractId, "deposit")
  const hash = Buffer.from(`deposit-${chain.sequence++}`)
    .toString("hex")
    .padEnd(64, "0")
    .slice(0, 64)
  land(hash, { fn: "transfer", contractId, status: "SUCCESS", effects: [] })
  addDeposit(escrow, from, amount as DecimalAmount, hash)
  recordEvent(escrow, hash, "tw_fund", { funder: from, amount })
  return hash
}

/**
 * A party's transaction on this escrow, as Trustless Work builds it: one contract call by `source`,
 * valid for 5 minutes. `fund_escrow(signer, amount)`, `change_milestone_status(updates, buyer)`,
 * `approve_and_release_milestones(seller, fee address, [0])`, `dispute_escrow(signer, reason)`.
 */
export function partyXdr(
  fn:
    | "fund_escrow"
    | "change_milestone_status"
    | "approve_and_release_milestones"
    | "dispute_escrow",
  source: string,
  contractId: string,
  amount = "0"
): string {
  const who = new Address(source).toScVal()
  const args =
    fn === "fund_escrow"
      ? [who, nativeToScVal(stroops(amount), { type: "i128" })]
      : fn === "change_milestone_status"
        ? [
            xdr.ScVal.scvVec([
              nativeToScVal(
                { milestone_index: 0, new_status: MILESTONE_STATUS_PAID },
                {
                  type: {
                    milestone_index: ["symbol", "u32"],
                    new_status: ["symbol", "string"],
                  },
                }
              ),
            ]),
            who,
          ]
        : fn === "approve_and_release_milestones"
          ? [
              who,
              new Address(TRUSTLESS_WORK_FEE_ADDRESS).toScVal(),
              nativeToScVal([0], { type: "u32" }),
            ]
          : [who, nativeToScVal("PARTY_DISPUTE", { type: "string" })]
  return built(source, contractId, fn, args)
}

/**
 * A transaction the network takes outside the app (a wallet), in a ledger closed at `at`: no
 * Trustless Work call. Refused by the contract, it lands `FAILED`.
 */
export function landOutside(signedXdr: string, at: Date): string {
  chain.closeTime = at
  try {
    return apply(signedXdr)
  } catch {
    return TransactionBuilder.fromXDR(signedXdr, Networks.TESTNET)
      .hash()
      .toString("hex")
  } finally {
    chain.closeTime = null
  }
}

/** The landed call of a hash, as Stellar RPC shows it (`readLandedInvocation`). */
export function landedInvocationOf(hash: string) {
  const landed = chain.landed.get(hash)
  if (!landed?.envelope) throw new Error(`not landed: ${hash}`)
  return {
    successful: landed.status === "SUCCESS",
    ledger: landed.ledger,
    applicationOrder: 1,
    call: readInvocation(landed.envelope),
  }
}

/** The source account of a landed hash (`readTransactionSource`). */
export function sourceOf(hash: string): string {
  const landed = chain.landed.get(hash)
  if (!landed?.envelope) throw new Error(`not landed: ${hash}`)
  const envelope = TransactionBuilder.fromXDR(landed.envelope, Networks.TESTNET)
  return (envelope as Transaction).source
}

/** Stellar RPC's answer for a hash (`findTransaction`). */
export function sightingOf(hash: string) {
  const landed = chain.unseen.has(hash) ? undefined : chain.landed.get(hash)
  return {
    source: "rpc" as const,
    status: landed?.status ?? ("NOT_FOUND" as const),
    ledger: landed?.ledger ?? null,
    closedAt: landed?.closedAt ?? null,
    latestLedgerCloseTime: chain.nodeTime ?? new Date(Date.now() - 60_000),
    oldestLedgerCloseTime: new Date(Date.now() - 24 * 3600_000),
  }
}

/** Horizon's effects of a landed transaction (`readTransactionEffects`). */
export function effectsOf(hash: string) {
  return chain.landed.get(hash)?.effects ?? []
}

export const twCalls = (): number => chain.calls.length

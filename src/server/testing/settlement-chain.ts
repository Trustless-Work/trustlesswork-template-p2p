import {
  Account,
  Address,
  BASE_FEE,
  nativeToScVal,
  Networks,
  Operation,
  scValToNative,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk"

import { TRUSTLESS_WORK_FEE_ADDRESS } from "@/domain/escrow-config"
import { calculateSettlement, compareAmounts, sumAmounts } from "@/domain/money"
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
}

interface Landed {
  readonly fn: string
  readonly contractId: string
  readonly status: "SUCCESS" | "FAILED"
  readonly ledger: number
  readonly closedAt: Date
  readonly effects: readonly Record<string, unknown>[]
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
    .setTimebounds(0, Math.floor(Date.now() / 1000) + 300)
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

function land(hash: string, landed: Omit<Landed, "ledger" | "closedAt">) {
  chain.ledger += 1
  chain.landed.set(hash, {
    ...landed,
    ledger: chain.ledger,
    closedAt: new Date(),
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
    chain.calls.push("buildDispute")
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
    chain.calls.push("buildResolveDispute")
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
    chain.calls.push("buildWithdrawRemainingFunds")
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
    chain.calls.push("sendTransaction")
    if (chain.crashBeforeSend) {
      chain.crashBeforeSend = false
      throw new Error("killed before the send")
    }
    const { hash, fn, contractId, args } = decode(signedXdr)
    if (chain.landed.has(hash)) {
      return { result: "submitted", txHash: hash, ledger: chain.ledger }
    }
    const escrow = escrowOf(contractId, "sendTransaction")
    if (fn === "dispute_escrow") {
      escrow.isDisputed = true
      land(hash, { fn, contractId, status: "SUCCESS", effects: [] })
    } else {
      const map = args[2] as Record<string, bigint>
      const asked = sumAmounts(Object.values(map).map(toAmount))
      const canPay =
        fn === "resolve_dispute" ? escrow.isDisputed : escrow.resolved
      if (!canPay || compareAmounts(asked, escrow.balance) !== 0) {
        // Contract error #17: lands as FAILED, the escrow unchanged (research §5).
        land(hash, { fn, contractId, status: "FAILED", effects: [] })
        throw rejected("sendTransaction", 422, "STELLAR_TX_OPERATION_FAILED")
      }
      const effects = payout(escrow)
      escrow.balance = ZERO
      if (fn === "resolve_dispute") {
        escrow.isDisputed = false
        escrow.resolved = true
      }
      land(hash, { fn, contractId, status: "SUCCESS", effects })
    }
    if (chain.crashAfterLanding) {
      chain.crashAfterLanding = false
      // The process died here: nothing it would run next (the failed send's lookup) ever runs.
      chain.unseen.add(hash)
      throw new Error("killed after the network took it")
    }
    return { result: "submitted", txHash: hash, ledger: chain.ledger }
  },
  readOnChainEscrow: async (contractId: string) => {
    chain.calls.push("readOnChainEscrow")
    const escrow = escrowOf(contractId, "readOnChainEscrow")
    return {
      dispute: { isDisputed: escrow.isDisputed, resolved: escrow.resolved },
      released: escrow.released,
    }
  },
  readOnChainBalance: async (contractId: string) => {
    chain.calls.push("readOnChainBalance")
    return escrowOf(contractId, "readOnChainBalance").balance
  },
}

/** Anyone sends the asset to the escrow (no Trustless Work call). */
export function deposit(contractId: string, amount: string): void {
  const escrow = escrowOf(contractId, "deposit")
  escrow.balance = sumAmounts([escrow.balance, amount as DecimalAmount])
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

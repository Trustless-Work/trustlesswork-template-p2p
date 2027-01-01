import "server-only"

import {
  type DeploySingleReleaseEscrowPayload,
  TrustlessWorkClient,
} from "@trustless-work/escrow-js"
import type { z } from "zod"

import { serverEnv } from "@/lib/env/server"
import type { DecimalAmount, StellarContractAddress } from "@/types"

import { toApiNumber } from "./amounts"
import { noteAnswer, noteCall } from "./call-meter"
import {
  type EscrowOperation,
  EscrowServiceError,
  NOT_CONFIGURED,
  parseRetryAfter,
} from "./errors"
import {
  type BuiltDeploy,
  type BuiltTransaction,
  buildTransactionSchema,
  deployBuildSchema,
  depositsPageSchema,
  eventsPageSchema,
  type EscrowDepositsPage,
  type EscrowEventsPage,
  type EscrowDetail,
  escrowBalancesSchema,
  escrowDetailSchema,
  type OnChainEscrow,
  onChainEscrowSchema,
  problemDetailsSchema,
  type SentTransaction,
  sendTransactionSchema,
} from "./schemas"

/** The SDK has no default timeout (research §1, TW-SDK-2). */
export const TIMEOUT_MS = 15_000
const SINGLE_RELEASE = "/escrow/single-release/v2"
const FEE_PERCENT = /^(0|[1-9]\d?)(\.\d{1,2})?$/

/** The API takes the platform fee as a percent number (TW-API-7), below 100. */
function toFeePercent(percent: string): number {
  if (!FEE_PERCENT.test(percent)) throw new RangeError("Invalid fee percent")
  return Number(percent)
}

export interface DeployEscrowInput extends Omit<
  DeploySingleReleaseEscrowPayload,
  "amount" | "platformFee"
> {
  readonly amount: DecimalAmount
  /** Percent with at most 2 decimals, for example `"1"` (TW-API-7). */
  readonly platformFee: string
}

export interface FundEscrowInput {
  readonly contractId: StellarContractAddress
  readonly signer: string
  readonly amount: DecimalAmount
}

/** The buyer's notice (OD-T14): milestone 0 of the single-release escrow gets `status`. */
export interface ChangeMilestoneStatusInput {
  readonly contractId: StellarContractAddress
  /** The service provider (the buyer): the payload's `serviceProvider`. */
  readonly signer: string
  /** At most 50 characters (live 400 `BAD_REQUEST`, 2026-12-25). */
  readonly status: string
  /** Opaque, at most 500 characters; absent keeps the current evidence (TW-API). */
  readonly evidence?: string
}

export interface ApproveAndReleaseInput {
  readonly contractId: StellarContractAddress
  readonly signer: string
  readonly milestoneIndexes: readonly number[]
}

/** The excess return (FR-017): the whole remaining balance, signed by the settlement resolver. */
export interface WithdrawRemainingFundsInput {
  readonly contractId: StellarContractAddress
  /** The dispute resolver that signs: the payload's `disputeResolver`. */
  readonly signer: string
  /** Their sum must be the escrow's balance (TW-API). */
  readonly distributions: readonly {
    readonly address: string
    readonly amount: DecimalAmount
  }[]
}

/** F-06: the platform wallet disputes the escrow (`CANCELLATION` or `CONFIRMATION_TIMEOUT`). */
export interface DisputeInput {
  readonly contractId: StellarContractAddress
  /** The platform wallet: the payload's `signer` and the source (research §2). */
  readonly signer: string
  readonly reason: string
}

/** F-06: the settlement resolver resolves the dispute, the whole balance to the seller (OD-T04). */
export interface ResolveDisputeInput {
  readonly contractId: StellarContractAddress
  readonly disputeResolver: string
  /** At least one; their sum must be the escrow's balance (research §5: `#17` otherwise). */
  readonly distributions: readonly {
    readonly address: string
    readonly amount: DecimalAmount
  }[]
}

export interface TrustlessWorkAdapter {
  buildDeploy(input: DeployEscrowInput): Promise<BuiltDeploy>
  buildFund(input: FundEscrowInput): Promise<BuiltTransaction>
  buildChangeMilestoneStatus(
    input: ChangeMilestoneStatusInput
  ): Promise<BuiltTransaction>
  buildApproveAndRelease(
    input: ApproveAndReleaseInput
  ): Promise<BuiltTransaction>
  buildWithdrawRemainingFunds(
    input: WithdrawRemainingFundsInput
  ): Promise<BuiltTransaction>
  buildDispute(input: DisputeInput): Promise<BuiltTransaction>
  buildResolveDispute(input: ResolveDisputeInput): Promise<BuiltTransaction>
  sendTransaction(signedXdr: string): Promise<SentTransaction>
  readEscrow(contractId: StellarContractAddress): Promise<EscrowDetail>
  readEscrowDeposits(
    contractId: StellarContractAddress,
    cursor?: string
  ): Promise<EscrowDepositsPage>
  /** Oldest first by default; newest first reads the end of a long escrow (FR-031). */
  readEscrowEvents(
    contractId: StellarContractAddress,
    cursor?: string,
    order?: "asc" | "desc"
  ): Promise<EscrowEventsPage>
  readOnChainEscrow(contractId: StellarContractAddress): Promise<OnChainEscrow>
  readOnChainBalance(contractId: StellarContractAddress): Promise<DecimalAmount>
}

export interface AdapterOptions {
  readonly baseURL: string
  readonly apiKey: string | undefined
  readonly timeoutMs?: number
  readonly fetch?: typeof fetch
}

/** Thrown inside our fetch, so the SDK never wraps it and `Retry-After` is kept. */
class UpstreamAnswer extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly retryAfter: string | null
  ) {
    super(`HTTP ${status}`)
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (text === "") return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function toServiceError(
  error: unknown,
  operation: EscrowOperation
): EscrowServiceError {
  if (error instanceof EscrowServiceError) return error

  if (error instanceof UpstreamAnswer) {
    const problem = problemDetailsSchema.safeParse(error.body)
    const details = {
      operation,
      status: error.status,
      code: problem.data?.code,
      traceId: problem.data?.traceId,
      retryAfterSeconds: parseRetryAfter(error.retryAfter),
    }
    if (error.status === 429) {
      return new EscrowServiceError({ ...details, kind: "rate_limited" })
    }
    if (error.status >= 500) {
      return new EscrowServiceError({ ...details, kind: "unavailable" })
    }
    return new EscrowServiceError({
      ...details,
      kind: problem.success ? "rejected" : "unexpected",
    })
  }

  if (error instanceof Error && error.name === "TimeoutError") {
    return new EscrowServiceError({ kind: "timeout", operation, cause: error })
  }
  return new EscrowServiceError({
    kind: "unavailable",
    operation,
    cause: error,
  })
}

/** Every call of the adapter: errors become `EscrowServiceError`, answers are checked. */
async function call<Schema extends z.ZodType>(
  operation: EscrowOperation,
  schema: Schema,
  request: () => Promise<unknown>
): Promise<z.output<Schema>> {
  let body: unknown
  try {
    body = await request()
  } catch (error) {
    throw toServiceError(error, operation)
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw new EscrowServiceError({
      kind: "unexpected",
      operation,
      cause: parsed.error,
    })
  }
  return parsed.data
}

export function createTrustlessWorkAdapter({
  baseURL,
  apiKey,
  timeoutMs = TIMEOUT_MS,
  fetch: fetchImpl = globalThis.fetch,
}: AdapterOptions): TrustlessWorkAdapter {
  const base = baseURL.replace(/\/$/, "")

  /**
   * The fetch of the SDK and of our own calls: a non-2xx answer throws here. A redirect is
   * refused: fetch would repeat the `x-api-key` header to the new host.
   */
  const fetchAnswer: typeof fetch = async (input, init) => {
    noteCall()
    const response = await fetchImpl(input, { ...init, redirect: "error" })
    noteAnswer(response.status, response.headers.get("retry-after"))
    if (response.ok) return response
    throw new UpstreamAnswer(
      response.status,
      await readBody(response),
      response.headers.get("retry-after")
    )
  }

  const sdk = new TrustlessWorkClient({
    baseURL: base,
    apiKey,
    timeoutMs,
    fetch: fetchAnswer,
  }).rest

  /** For the endpoints the SDK lacks (TW-SDK-4, TW-SDK-5): same host, key and timeout. */
  async function rest(path: string, body?: unknown): Promise<unknown> {
    const response = await fetchAnswer(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        "x-api-key": apiKey ?? "",
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    return readBody(response)
  }

  function configured<Args extends unknown[], Result>(
    operation: EscrowOperation,
    run: (...args: Args) => Promise<Result>
  ): (...args: Args) => Promise<Result> {
    return (...args) => {
      if (!apiKey) {
        return Promise.reject(
          new EscrowServiceError({
            kind: "unavailable",
            operation,
            code: NOT_CONFIGURED,
          })
        )
      }
      return run(...args)
    }
  }

  const id = encodeURIComponent

  return {
    // Amounts are converted before the call: a bad one is our bug, not the service's.
    buildDeploy: configured("buildDeploy", async (input) => {
      const payload = {
        ...input,
        amount: toApiNumber(input.amount),
        platformFee: toFeePercent(input.platformFee),
      }
      return call("buildDeploy", deployBuildSchema, () =>
        sdk.deployEscrow(payload, "single-release")
      )
    }),
    buildFund: configured("buildFund", async (input) => {
      const payload = { ...input, amount: toApiNumber(input.amount) }
      return call("buildFund", buildTransactionSchema, () =>
        sdk.fundEscrow(payload, "single-release")
      )
    }),
    // Single-release has one milestone: index 0 (escrow-config.ts).
    buildChangeMilestoneStatus: configured(
      "buildChangeMilestoneStatus",
      ({ contractId, signer, status, evidence }) =>
        call("buildChangeMilestoneStatus", buildTransactionSchema, () =>
          sdk.changeMilestoneStatus(
            {
              contractId,
              serviceProvider: signer,
              updates: [
                {
                  index: 0,
                  newStatus: status,
                  ...(evidence !== undefined && { newEvidence: evidence }),
                },
              ],
            },
            "single-release"
          )
        )
    ),
    // The SDK only has the multi-release path (TW-SDK-4, G-10).
    buildApproveAndRelease: configured("buildApproveAndRelease", (input) =>
      call("buildApproveAndRelease", buildTransactionSchema, () =>
        rest(`${SINGLE_RELEASE}/approve-and-release-milestones`, input)
      )
    ),
    // Amounts as numbers, like the fund (TW-API-6).
    buildWithdrawRemainingFunds: configured(
      "buildWithdrawRemainingFunds",
      ({ contractId, signer, distributions }) =>
        call("buildWithdrawRemainingFunds", buildTransactionSchema, () =>
          rest(`${SINGLE_RELEASE}/withdraw-remaining-funds`, {
            contractId,
            disputeResolver: signer,
            distributions: distributions.map(({ address, amount }) => ({
              address,
              amount: toApiNumber(amount),
            })),
          })
        )
    ),
    buildDispute: configured("buildDispute", ({ contractId, signer, reason }) =>
      call("buildDispute", buildTransactionSchema, () =>
        rest(`${SINGLE_RELEASE}/dispute`, { contractId, signer, reason })
      )
    ),
    // An empty list is a 400 upstream (research §5): our bug, refused before the call.
    buildResolveDispute: configured(
      "buildResolveDispute",
      async ({ contractId, disputeResolver, distributions }) => {
        if (distributions.length === 0) {
          throw new RangeError("A resolve needs at least one distribution")
        }
        const payload = {
          contractId,
          disputeResolver,
          distributions: distributions.map(({ address, amount }) => ({
            address,
            amount: toApiNumber(amount),
          })),
        }
        return call("buildResolveDispute", buildTransactionSchema, () =>
          rest(`${SINGLE_RELEASE}/resolve-dispute`, payload)
        )
      }
    ),
    sendTransaction: configured("sendTransaction", (signedXdr) =>
      call("sendTransaction", sendTransactionSchema, () =>
        sdk.sendTransaction(signedXdr)
      )
    ),
    readEscrow: configured("readEscrow", (contractId) =>
      call("readEscrow", escrowDetailSchema, () => sdk.getEscrow(contractId))
    ),
    readEscrowDeposits: configured("readEscrowDeposits", (contractId, cursor) =>
      call("readEscrowDeposits", depositsPageSchema, () =>
        rest(
          `/escrows/${id(contractId)}/deposits?limit=200` +
            (cursor ? `&cursor=${id(cursor)}` : "")
        )
      )
    ),
    // Oldest first unless asked, so a page cut by a later event never hides an earlier one.
    readEscrowEvents: configured(
      "readEscrowEvents",
      (contractId, cursor, order: "asc" | "desc" = "asc") =>
        call("readEscrowEvents", eventsPageSchema, () =>
          rest(
            `/escrows/${id(contractId)}/events?limit=100&order=${order}` +
              (cursor ? `&cursor=${id(cursor)}` : "")
          )
        )
    ),
    readOnChainEscrow: configured("readOnChainEscrow", (contractId) =>
      call("readOnChainEscrow", onChainEscrowSchema, () =>
        rest(`${SINGLE_RELEASE}/${id(contractId)}`)
      )
    ),
    readOnChainBalance: configured("readOnChainBalance", async (contractId) => {
      const balances = await call(
        "readOnChainBalance",
        escrowBalancesSchema,
        () =>
          rest(`${SINGLE_RELEASE}/escrow-balances?addresses=${id(contractId)}`)
      )
      const entry = balances.find(({ address }) => address === contractId)
      if (!entry) {
        throw new EscrowServiceError({
          kind: "unexpected",
          operation: "readOnChainBalance",
        })
      }
      return entry.balance
    }),
  }
}

let adapter: TrustlessWorkAdapter | undefined

/** The adapter configured from `serverEnv`; the only way the app reaches Trustless Work. */
export function trustlessWork(): TrustlessWorkAdapter {
  adapter ??= createTrustlessWorkAdapter({
    baseURL: serverEnv.trustlessWork.apiUrl,
    apiKey: serverEnv.trustlessWork.apiKey,
  })
  return adapter
}

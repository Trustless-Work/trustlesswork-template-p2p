"use client"

import { useQuery } from "@tanstack/react-query"

import { Figures } from "@/components/shared/figures"
import { LoadError } from "@/components/shared/load-error"
import { TextLink } from "@/components/shared/text-link"
import { Notice } from "@/components/ui/notice"
import { Skeleton } from "@/components/ui/skeleton"
import { compareAmounts } from "@/domain/money"
import { transactionUrl } from "@/helpers/stellar.helper"
import { amountText } from "@/helpers/trade-text.helper"
import type { DecimalAmount } from "@/types"

import { paymentKeys } from "../hooks/use-payment-details"
import type { TradeResult as Result } from "../schemas/payment.schema"
import { readResult } from "../services/payment.service"
import { TRANSACTION_LABELS } from "../utils/payment-text"
import { CopyRows } from "./payment-details-card"

/** While the rows of the release are not read yet, the result is asked for again. */
export const RESULT_WAIT_MS = 10_000

const isPending = (result: Result | null | undefined) =>
  !result || result.gross === null

/** Mirrors the figures and the links (SKELETONS.mdc). */
const ResultSkeleton = () => (
  <div className="flex flex-col gap-6" aria-hidden>
    <div className="flex flex-col gap-3">
      {Array.from({ length: 4 }).map((_, index) => (
        <div key={index} className="flex justify-between gap-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-24" />
        </div>
      ))}
    </div>
    <div className="flex flex-col gap-2 border-t pt-4">
      <Skeleton className="h-3 w-28" />
      <Skeleton className="h-4 w-36" />
      <Skeleton className="h-4 w-32" />
    </div>
  </div>
)

const amount = (value: string | null, code: string) =>
  amountText(value as DecimalAmount | null, code)

/** What a release and a return to the seller (F-06) call each figure and transaction. */
const TEXTS = {
  release: {
    gross: "Released from escrow",
    net: "The buyer received",
    excess: "Returned to the seller above the order",
    pending:
      "The figures show here once the payout is read on the network and adds up to the order. Nothing to do.",
    labels: TRANSACTION_LABELS,
  },
  return: {
    gross: "Returned from escrow",
    net: "The seller received",
    excess: "Returned to the seller later",
    pending:
      "The figures show here once the return is read on the network and adds up. Nothing to do.",
    labels: { ...TRANSACTION_LABELS, RESOLVE_DISPUTE: "The return" },
  },
} as const

/**
 * The end of a completed trade (FR-030), or the return of a cancelled order (FR-036): gross, both
 * fees, net and each transaction, only from the money rows. While those rows are missing or do not
 * add up, it shows no figure and asks again.
 */
export const TradeResult = ({
  orderId,
  assetCode,
  kind = "release",
}: {
  orderId: string
  assetCode: string
  /** `return`: a cancelled order's USDC back to the seller, with the hashes to copy. */
  kind?: keyof typeof TEXTS
}) => {
  const texts = TEXTS[kind]
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: paymentKeys.result(orderId),
    queryFn: ({ signal }) => readResult(orderId, signal),
    refetchInterval: ({ state }) =>
      state.data && isPending(state.data.result) ? RESULT_WAIT_MS : false,
  })

  if (!data) {
    return error ? (
      <LoadError what="the result" isRetrying={isFetching} onRetry={refetch} />
    ) : (
      <ResultSkeleton />
    )
  }

  const { result, protocolFeePercent, platformFeePercent } = data
  const excess = result?.excessReturned ?? null
  const hasExcess =
    excess !== null &&
    compareAmounts(excess as DecimalAmount, "0" as DecimalAmount) > 0

  return (
    <div className="flex flex-col gap-6">
      {isPending(result) && (
        <Notice title="The amounts are being recorded">{texts.pending}</Notice>
      )}
      <Figures
        rows={[
          {
            label: texts.gross,
            value: amount(result?.gross ?? null, assetCode),
          },
          {
            label: `Trustless Work fee, ${protocolFeePercent} %`,
            value: amount(result?.protocolFee ?? null, assetCode),
          },
          {
            label: `Platform fee, ${platformFeePercent} %`,
            value: amount(result?.platformFee ?? null, assetCode),
          },
          {
            label: texts.net,
            value: amount(result?.net ?? null, assetCode),
          },
          ...(hasExcess
            ? [
                {
                  label: texts.excess,
                  value: amount(excess, assetCode),
                },
              ]
            : []),
        ]}
      />
      {kind === "return" && result && result.transactions.length > 0 && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="label-mono text-muted-foreground">Transactions</h3>
          <CopyRows
            rows={result.transactions.map(({ action, txHash }) => ({
              label:
                texts.labels[action as keyof typeof texts.labels] ?? action,
              value: txHash,
            }))}
          />
        </div>
      )}
      {kind === "release" && result && result.transactions.length > 0 && (
        <div className="flex flex-col gap-2 border-t pt-4">
          <h3 className="label-mono text-muted-foreground">Transactions</h3>
          <ul className="flex flex-col">
            {result.transactions.map(({ action, txHash }) => (
              <li key={txHash}>
                <TextLink href={transactionUrl(txHash)}>
                  {TRANSACTION_LABELS[action] ?? action}
                </TextLink>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

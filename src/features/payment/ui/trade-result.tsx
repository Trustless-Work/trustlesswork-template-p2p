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

/**
 * The end of a completed trade (FR-030): gross, both fees, net and each transaction, only from the
 * money rows. While those rows are missing or do not add up, it shows no figure.
 */
export const TradeResult = ({
  orderId,
  assetCode,
}: {
  orderId: string
  assetCode: string
}) => {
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
        <Notice title="The amounts are being recorded">
          The figures show here once the payout is read on the network and adds
          up to the order. Nothing to do.
        </Notice>
      )}
      <Figures
        rows={[
          {
            label: "Released from escrow",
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
            label: "The buyer received",
            value: amount(result?.net ?? null, assetCode),
          },
          ...(hasExcess
            ? [
                {
                  label: "Returned to the seller above the order",
                  value: amount(excess, assetCode),
                },
              ]
            : []),
        ]}
      />
      {result && result.transactions.length > 0 && (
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

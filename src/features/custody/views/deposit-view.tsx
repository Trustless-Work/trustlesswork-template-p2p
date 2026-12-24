"use client"

import Link from "next/link"

import { LoadError } from "@/components/shared/load-error"
import { TextLink } from "@/components/shared/text-link"
import { Button, buttonVariants } from "@/components/ui/button"
import { Notice } from "@/components/ui/notice"
import { contractUrl, transactionUrl } from "@/helpers/stellar.helper"
import { amountText } from "@/helpers/trade-text.helper"
import { useWallet } from "@/hooks/use-wallet"
import { HttpError } from "@/lib/http"
import type { DecimalAmount } from "@/types"

import { type ApproveState, useApprove } from "../hooks/use-approve"
import { useDeposit, useDepositOrder } from "../hooks/use-deposit"
import type { DepositOrder, DepositStatus } from "../schemas/deposit.schema"
import { DepositSkeleton } from "../ui/deposit-skeleton"
import { DepositStep, type StepState } from "../ui/deposit-step"
import {
  checkText,
  type DepositProblem,
  endedText,
  excessText,
  FAUCET_URL,
  NOT_CONFIGURED,
  PHASE_TEXT,
  readinessText,
  sendProblemText,
  STEP_TEXT,
} from "../utils/deposit-text"

const STEPS = ["DEPLOY", "FUND", "VERIFY"] as const
type Step = (typeof STEPS)[number]

/** Which of the three steps the server is at: 3 when all are done, -1 when deposits are closed. */
export function currentStep(status: DepositStatus): number {
  const { step, transaction, check } = status
  if (step === "DEPLOY") return 0
  if (step === "FUND") return 1
  if (step === "VERIFY") return 2
  if (step === "WAIT") return transaction?.action === "DEPLOY" ? 0 : 1
  const isVerified =
    transaction?.action === "FUND" &&
    transaction.status === "CONFIRMED" &&
    (check?.result === "pass" || transaction.orderState !== "CREATED")
  return isVerified ? 3 : -1
}

/** What happens now: the seller's own approval while in flight, otherwise what the server says. */
function phaseOf(
  status: DepositStatus,
  local: ApproveState["phase"]
): string | undefined {
  if (local === "preparing" || local === "approving" || local === "sending") {
    return PHASE_TEXT[local]
  }
  if (local === "checking") return "Checking whether it was sent…"
  const { step, transaction, check } = status
  if (step === "WAIT") {
    return transaction?.status === "CONFIRMED"
      ? PHASE_TEXT.recording
      : PHASE_TEXT.confirming
  }
  if (step === "VERIFY" && check?.result !== "failed")
    return PHASE_TEXT.checking
  return undefined
}

function stateOf(
  index: number,
  current: number,
  status: DepositStatus,
  phase: string | undefined
): StepState {
  if (index < current) return "done"
  if (index > current) return "todo"
  if (status.check?.result === "failed") return "failed"
  return phase ? "running" : "current"
}

/** A done step links to what proves it, on the network. */
const Proof = ({ step, status }: { step: Step; status: DepositStatus }) => {
  if (step === "DEPLOY" && status.contractId) {
    return (
      <TextLink href={contractUrl(status.contractId)}>View the escrow</TextLink>
    )
  }
  const fund = status.transaction
  if (
    step === "FUND" &&
    fund?.action === "FUND" &&
    fund.status === "CONFIRMED"
  ) {
    return (
      <TextLink href={transactionUrl(fund.txHash)}>View the deposit</TextLink>
    )
  }
  return null
}

const Steps = ({
  status,
  current,
  phase,
  children,
}: {
  status: DepositStatus
  current: number
  phase: string | undefined
  children?: React.ReactNode
}) => (
  <ol className="flex flex-col divide-y">
    {STEPS.map((step, index) => (
      <DepositStep
        key={step}
        number={index + 1}
        title={STEP_TEXT[step].title}
        description={STEP_TEXT[step].description}
        state={stateOf(index, current, status, phase)}
        phase={index === current ? phase : undefined}
      >
        {index === current && children}
        {index < current && <Proof step={step} status={status} />}
      </DepositStep>
    ))}
  </ol>
)

const FixAction = ({
  problem,
  orderId,
  onReload,
}: {
  problem: DepositProblem
  orderId: string
  onReload: () => void
}) => {
  switch (problem.fix) {
    case "onboarding":
      return (
        <Link
          href={`/onboarding?next=${encodeURIComponent(`/orders/${orderId}`)}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Open wallet setup
        </Link>
      )
    case "faucet":
      return <TextLink href={FAUCET_URL}>Open the faucet</TextLink>
    case "reload":
      return (
        <Button variant="outline" size="sm" onClick={onReload}>
          Show where it stands
        </Button>
      )
    default:
      return null
  }
}

const ProblemNotice = ({
  problem,
  orderId,
  onReload,
}: {
  problem: DepositProblem
  orderId: string
  onReload: () => void
}) => (
  <Notice
    variant="error"
    title={problem.title}
    className="w-full"
    action={
      <FixAction problem={problem} orderId={orderId} onReload={onReload} />
    }
  >
    {problem.description}
  </Notice>
)

interface SellerStepsProps {
  orderId: string
  order: DepositOrder
  status: DepositStatus
  isRefreshing: boolean
  onRefresh: () => void
}

const SellerSteps = ({
  orderId,
  order,
  status,
  isRefreshing,
  onRefresh,
}: SellerStepsProps) => {
  const { wallet } = useWallet()
  const { state, isBusy, approve, sendAgain, checkAgain, dismiss } = useApprove(
    orderId,
    wallet
  )
  const amount = amountText(order.assetAmount as DecimalAmount, order.assetCode)
  const current = currentStep(status)
  const phase = phaseOf(status, state.phase)
  const needsApproval = status.step === "DEPLOY" || status.step === "FUND"
  const problems = needsApproval ? (status.readiness?.problems ?? []) : []
  const { transaction, check } = status
  const isHeld =
    isBusy || state.phase === "unsent" || state.phase === "unconfirmed"
  const ended =
    needsApproval &&
    state.phase === "idle" &&
    transaction?.action === status.step &&
    (transaction.status === "FAILED" || transaction.status === "EXPIRED")
      ? endedText(transaction.action, transaction.status, transaction.errorCode)
      : null
  const sendProblem =
    status.step === "WAIT" && transaction?.errorCode
      ? sendProblemText(transaction.errorCode)
      : null
  const checkMessage =
    status.step === "VERIFY" && check && check.result !== "pass"
      ? checkText(check.result, check.reason)
      : null
  const reload = () => {
    dismiss()
    onRefresh()
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        You approve two transactions in your wallet: the first creates this
        order&apos;s escrow, the second moves {amount} into it. The app prepares
        both; nothing moves until you approve, and the order changes only when
        the network confirms it.
      </p>
      <Steps status={status} current={current} phase={phase}>
        {state.phase === "failed" && (
          <ProblemNotice
            problem={state.problem}
            orderId={orderId}
            onReload={reload}
          />
        )}
        {(state.phase === "unsent" || state.phase === "unconfirmed") && (
          <Notice
            variant="error"
            title={state.text.title}
            className="w-full"
            action={
              state.phase === "unsent" ? (
                <Button variant="outline" size="sm" onClick={() => sendAgain()}>
                  Send it again
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => checkAgain()}
                >
                  Check again
                </Button>
              )
            }
          >
            {state.text.description}
          </Notice>
        )}
        {ended && (
          <Notice title={ended.title} className="w-full">
            {ended.description}
          </Notice>
        )}
        {sendProblem && (
          <Notice title={sendProblem.title} className="w-full">
            {sendProblem.description}
          </Notice>
        )}
        {checkMessage && check && (
          <Notice
            variant={check.result === "failed" ? "error" : "info"}
            title={checkMessage.title}
            className="w-full"
          >
            {checkMessage.description}
          </Notice>
        )}
        {problems.map((problem) => (
          <ProblemNotice
            key={problem}
            problem={readinessText(problem, {
              code: order.assetCode,
              amount: order.assetAmount,
              balance: status.readiness?.assetBalance ?? "0",
            })}
            orderId={orderId}
            onReload={reload}
          />
        ))}
        {needsApproval && (
          <>
            <p className="text-sm text-muted-foreground">{excessText(order)}</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={() => approve()}
                disabled={isHeld || problems.length > 0}
              >
                {status.step === "DEPLOY"
                  ? "Create the escrow"
                  : `Deposit ${amount}`}
              </Button>
              {problems.length > 0 && (
                <Button
                  variant="outline"
                  onClick={onRefresh}
                  disabled={isRefreshing}
                >
                  {isRefreshing ? "Checking…" : "Check again"}
                </Button>
              )}
            </div>
          </>
        )}
      </Steps>
    </div>
  )
}

const BuyerSteps = ({
  order,
  status,
}: {
  order: DepositOrder
  status: DepositStatus
}) => {
  const current = currentStep(status)

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        The seller is putting{" "}
        {amountText(order.assetAmount as DecimalAmount, order.assetCode)} in
        escrow, with two approvals in their wallet. Do not pay yet: the payment
        details appear when the order is in custody.
      </p>
      <Steps status={status} current={current} phase={phaseOf(status, "idle")}>
        {status.check?.result === "failed" && (
          <Notice
            variant="error"
            title="The deposit did not pass the checks"
            className="w-full"
          >
            Do not pay. The order waits for its deadline, and the platform was
            alerted.
          </Notice>
        )}
      </Steps>
    </div>
  )
}

/**
 * The deposit of an order in `CREATED` (FR-029 to FR-032): the seller's three steps, or what the buyer
 * waits for. Everything comes from the server, so a reload shows the same step.
 */
export const DepositView = ({ orderId }: { orderId: string }) => {
  const order = useDepositOrder(orderId)
  const role = order.data?.role
  const status = useDeposit(orderId, role === "buyer")

  if (!order.data || !status.data) {
    if (
      status.error instanceof HttpError &&
      status.error.code === "ESCROW_UNAVAILABLE"
    ) {
      return (
        <Notice title={NOT_CONFIGURED.title}>
          {NOT_CONFIGURED.description}
        </Notice>
      )
    }
    const error = order.error ?? status.error
    return error ? (
      <LoadError
        what="the deposit"
        isRetrying={order.isFetching || status.isFetching}
        onRetry={() => {
          void order.refetch()
          void status.refetch()
        }}
      />
    ) : (
      <DepositSkeleton />
    )
  }

  if (role === "arbiter") return null
  if (currentStep(status.data) === -1) {
    return (
      <Notice title="Deposits are closed for this order">
        The time to deposit is over, or the order is being cancelled.
      </Notice>
    )
  }

  return role === "seller" ? (
    <SellerSteps
      orderId={orderId}
      order={order.data}
      status={status.data}
      isRefreshing={status.isFetching}
      onRefresh={() => void status.refetch()}
    />
  ) : (
    <BuyerSteps order={order.data} status={status.data} />
  )
}

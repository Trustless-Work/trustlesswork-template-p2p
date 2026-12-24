import "server-only"

import { contractUrl } from "@/helpers/stellar.helper"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import type { PlatformAddresses } from "@/lib/env/classes/escrow-env"
import { serverEnv } from "@/lib/env/server"
import { trustlessWork } from "@/lib/trustless-work/client"
import { isEscrowServiceError } from "@/lib/trustless-work/errors"
import type { OnChainEscrow } from "@/lib/trustless-work/schemas"
import {
  type DecimalAmount,
  isDecimalAmount,
  type StellarContractAddress,
} from "@/types"

import { escrowAssetContractId } from "./escrow-config"
import { findOrder } from "./orders"

const VIEWER_URL = "https://viewer.trustlesswork.com"
const NOT_INDEXED = "ESCROW_NOT_FOUND"

/** Who an escrow address is for this platform; `unknown` if it is nobody it knows now. */
export type EscrowPartyName =
  "buyer" | "seller" | keyof PlatformAddresses | "unknown"

/** The escrow roles of Trustless Work v2, in the order they are shown. */
export type EscrowRole =
  | "approver"
  | "serviceProvider"
  | "releaseSigner"
  | "disputeResolver"
  | "receiver"
  | "platform"
  | "admin"
  | "observer"

export type EscrowPanel =
  | { exists: false }
  | {
      exists: true
      contractId: StellarContractAddress
      assetCode: string
      status: string
      amount: DecimalAmount
      balance: DecimalAmount
      milestone: { description: string; status: string; approved: boolean }
      roles: { role: EscrowRole; address: string; name: EscrowPartyName }[]
      deposits: {
        from: string
        fromName: EscrowPartyName
        amount: DecimalAmount
        txHash: string
        at: string
      }[]
      depositsHasMore: boolean
      viewerUrl: string
      explorerUrl: string
    }

function unavailable(message: string, cause: unknown): ApiError {
  return new ApiError(503, "ESCROW_UNAVAILABLE", message, { cause })
}

function rolesOf({ roles }: OnChainEscrow): [EscrowRole, string][] {
  const each = (role: EscrowRole, addresses: readonly string[]) =>
    addresses.map((address) => [role, address] as [EscrowRole, string])
  return [
    ...each("approver", roles.approvers),
    ...each("serviceProvider", roles.serviceProviders),
    ...each("releaseSigner", roles.releaseSigners),
    ...each("disputeResolver", roles.disputeResolvers),
    ...each("receiver", [roles.receiver]),
    ...each("platform", [roles.platform]),
    ...each("admin", [roles.admin]),
    ...each("observer", roles.observers),
  ]
}

/** Names come from today's settings: an address they no longer hold is `unknown`. */
function namerOf(
  order: { buyerAddress: string; sellerAddress: string },
  platform: PlatformAddresses | null
): (address: string) => EscrowPartyName {
  const known = new Map<string, EscrowPartyName>(
    Object.entries(platform ?? {}).map(
      ([name, address]) => [address, name] as [string, EscrowPartyName]
    )
  )
  known.set(order.buyerAddress, "buyer")
  known.set(order.sellerAddress, "seller")
  return (address) => known.get(address) ?? "unknown"
}

/** Both reads at once. The read-model's "not indexed yet" wins, whatever failed first. */
async function readLive(contractId: StellarContractAddress) {
  const tw = trustlessWork()
  const [detail, onChain] = await Promise.allSettled([
    tw.readEscrow(contractId),
    tw.readOnChainEscrow(contractId),
  ])
  if (detail.status === "fulfilled" && onChain.status === "fulfilled") {
    return [detail.value, onChain.value] as const
  }

  const error: unknown =
    detail.status === "rejected"
      ? detail.reason
      : (onChain as PromiseRejectedResult).reason
  if (!isEscrowServiceError(error)) throw error
  throw unavailable(
    detail.status === "rejected" && error.code === NOT_INDEXED
      ? "Trustless Work has not indexed this escrow yet. Try again in a moment."
      : "Trustless Work could not be read. Try again in a moment.",
    error
  )
}

/**
 * The escrow of an order, read from Trustless Work on every call and never stored
 * (FR-033, `OD-T19`). Whoever cannot read the order gets its 404 (FR-034).
 */
export async function readEscrowPanel(
  session: AuthSession,
  orderId: string
): Promise<EscrowPanel> {
  // Both at once; nothing of the escrow is used before the access check passes.
  const [{ assetCode }, escrow] = await Promise.all([
    findOrder(session, orderId),
    db.escrow.findUnique({
      where: { orderId },
      select: {
        contractId: true,
        order: {
          select: {
            buyerAddress: true,
            sellerAddress: true,
            assetCode: true,
            assetIssuer: true,
          },
        },
      },
    }),
  ])
  if (!escrow) return { exists: false }

  const contractId = escrow.contractId as StellarContractAddress
  const [detail, onChain] = await readLive(contractId)
  const [milestone] = onChain.milestones
  if (!milestone) {
    throw unavailable(
      "Trustless Work gave an escrow without a milestone.",
      null
    )
  }
  const nameOf = namerOf(escrow.order, serverEnv.escrow.platformAddresses)
  const asset = escrowAssetContractId(escrow.order)

  return {
    exists: true,
    contractId,
    assetCode,
    status: detail.escrow.status,
    amount: detail.escrow.amount,
    balance: detail.escrow.balance,
    milestone: {
      description: milestone.description,
      status: milestone.status,
      approved: milestone.approvals.approvalCount >= milestone.approvals.target,
    },
    roles: rolesOf(onChain).map(([role, address]) => ({
      role,
      address,
      name: nameOf(address),
    })),
    // Anyone can send any token to an escrow: only the order's asset is shown as an amount of it.
    deposits: detail.deposits.flatMap(({ amount, assetInfo, ...deposit }) =>
      assetInfo.contractId === asset && isDecimalAmount(amount)
        ? [
            {
              from: deposit.fromAddress,
              fromName: nameOf(deposit.fromAddress),
              amount,
              txHash: deposit.txHash,
              at: deposit.ledgerClosedAt,
            },
          ]
        : []
    ),
    depositsHasMore: detail.depositsHasMore,
    viewerUrl: `${VIEWER_URL}/${contractId}`,
    explorerUrl: contractUrl(contractId),
  }
}

import "server-only"

import { Asset, Networks } from "@stellar/stellar-sdk"

import { buildEscrowConfig, type EscrowConfig } from "@/domain/escrow-config"
import type { Order } from "@/generated/prisma/client"
import { toDecimalAmount } from "@/helpers/decimal.helper"
import { serverEnv } from "@/lib/env/server"

/**
 * The contract (SAC) of the order's asset on testnet: the escrow trustline, and the only asset
 * whose deposits count (#50) or are shown (escrow panel). Needs no escrow settings.
 */
export function escrowAssetContractId(
  order: Pick<Order, "assetCode" | "assetIssuer">
): string {
  return new Asset(order.assetCode, order.assetIssuer).contractId(
    Networks.TESTNET
  )
}

/**
 * The escrow of this order (escrow-integration §3), from its frozen conditions and the platform
 * wallets: the deploy payload (#49) and what the deposit checks expect (#50). Null without the
 * escrow settings. Throws `EscrowRolesError`.
 */
export function expectedEscrowConfig(order: Order): EscrowConfig | null {
  const wallets = serverEnv.escrow.platformAddresses
  if (!wallets) return null

  return buildEscrowConfig(
    {
      orderId: order.id,
      sellerAddress: order.sellerAddress,
      buyerAddress: order.buyerAddress,
      assetCode: order.assetCode,
      assetAmount: toDecimalAmount(order.assetAmount),
      protocolFeePercent: order.protocolFeePercent.toFixed(),
      platformFeePercent: order.platformFeePercent.toFixed(),
    },
    wallets,
    escrowAssetContractId(order)
  )
}

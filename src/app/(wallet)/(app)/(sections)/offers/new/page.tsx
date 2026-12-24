import { PROTOCOL_FEE_PERCENT } from "@/domain/money"
import { PublishOfferView } from "@/features/offers/views/publish-offer-view"
import { requirePageSession } from "@/lib/auth/require-page-session"
import { serverEnv } from "@/lib/env/server"

export default async function PublishOfferPage() {
  const { walletAddress, isArbiter } = await requirePageSession()
  const { asset, platformFeePercent } = serverEnv.escrow

  return (
    <PublishOfferView
      address={walletAddress}
      isArbiter={isArbiter}
      asset={asset}
      fees={{ protocolFeePercent: PROTOCOL_FEE_PERCENT, platformFeePercent }}
    />
  )
}

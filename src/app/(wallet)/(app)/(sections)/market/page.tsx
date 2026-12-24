import { PROTOCOL_FEE_PERCENT } from "@/domain/money"
import { requirePageSession } from "@/lib/auth/require-page-session"
import { serverEnv } from "@/lib/env/server"

import { MarketScreen } from "./market-screen"

/** The offers come from the API, which checks the session. */
export default async function MarketPage() {
  const { isArbiter } = await requirePageSession()
  const { asset, platformFeePercent } = serverEnv.escrow

  return (
    <MarketScreen
      assetCode={asset.code}
      fees={{ protocolFeePercent: PROTOCOL_FEE_PERCENT, platformFeePercent }}
      canTrade={!isArbiter}
    />
  )
}

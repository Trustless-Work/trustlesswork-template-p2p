import { MarketView } from "@/features/offers/views/market-view"
import { serverEnv } from "@/lib/env/server"

/** The offers come from the API, which checks the session. */
export default function MarketPage() {
  return <MarketView assetCode={serverEnv.escrow.asset.code} />
}

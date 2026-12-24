import { Notice } from "@/components/ui/notice"
import type { FeePercents } from "@/domain/money"
import type { EscrowAsset } from "@/types"

import { OfferForm } from "../ui/offer-form"

interface PublishOfferViewProps {
  address: string
  isArbiter: boolean
  asset: EscrowAsset
  fees: FeePercents
}

export const PublishOfferView = ({
  isArbiter,
  ...offer
}: PublishOfferViewProps) => (
  <div className="flex flex-col gap-6">
    <h1 className="headline text-2xl">Publish an offer</h1>
    {isArbiter ? (
      <Notice title="The arbiter cannot trade">
        This account resolves disputes, so it cannot be part of an order. Use
        another account to publish offers.
      </Notice>
    ) : (
      <OfferForm {...offer} />
    )}
  </div>
)

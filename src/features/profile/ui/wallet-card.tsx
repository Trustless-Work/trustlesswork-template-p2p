import { CopyButton } from "@/components/shared/copy-button"
import { TextLink } from "@/components/shared/text-link"
import { Card } from "@/components/ui/card"
import { accountUrl } from "@/helpers/stellar.helper"
import type { EscrowAsset } from "@/types"

import { PasskeyStatus } from "./passkey-status"
import { WalletBalances } from "./wallet-balances"

interface WalletCardProps {
  address: string
  asset: EscrowAsset
}

export const WalletCard = ({ address, asset }: WalletCardProps) => (
  <Card>
    <h2 className="headline text-lg">Wallet</h2>
    <div className="flex flex-col items-start gap-1">
      <div className="flex w-full items-start justify-between gap-3">
        <p className="min-w-0 font-mono text-sm break-all">{address}</p>
        <CopyButton text={address} label="your address" />
      </div>
      <TextLink href={accountUrl(address)}>View account</TextLink>
    </div>
    <WalletBalances address={address} asset={asset} />
    <PasskeyStatus />
  </Card>
)

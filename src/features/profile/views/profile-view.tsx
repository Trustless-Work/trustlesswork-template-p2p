import type { EscrowAsset } from "@/types"

import { DisplayNameCard } from "../ui/display-name-card"
import { PaymentAccountsCard } from "../ui/payment-accounts-card"
import { WalletCard } from "../ui/wallet-card"

interface ProfileViewProps {
  address: string
  displayName: string | null
  asset: EscrowAsset
  /** The session belongs to another feature: the route brings its sign-out. */
  signOut: React.ReactNode
}

export const ProfileView = ({
  address,
  displayName,
  asset,
  signOut,
}: ProfileViewProps) => (
  <div className="flex flex-col gap-6">
    <h1 className="headline text-2xl">Profile</h1>
    <div className="grid items-start gap-6 lg:grid-cols-5">
      <div className="min-w-0 lg:col-span-3">
        <PaymentAccountsCard />
      </div>
      <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
        <DisplayNameCard address={address} displayName={displayName} />
        <WalletCard address={address} asset={asset} />
        {signOut}
      </div>
    </div>
  </div>
)

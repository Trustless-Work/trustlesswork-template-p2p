import type { PaymentDetails } from "../schemas/payment.schema"
import { ReceivedAccount } from "./received-account"

/** The seller in custody: nothing to do but wait, and where the money should arrive. */
export const SellerWaiting = ({ details }: { details: PaymentDetails }) => (
  <div className="flex flex-col gap-4">
    <p className="text-sm text-muted-foreground">
      The buyer pays you outside this app, then says so here. Nothing to do
      until then.
    </p>
    <ReceivedAccount details={details} />
  </div>
)

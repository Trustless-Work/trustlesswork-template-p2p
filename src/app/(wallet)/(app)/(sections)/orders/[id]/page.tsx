import { DepositView } from "@/features/custody/views/deposit-view"
import { EscrowPanelView } from "@/features/custody/views/escrow-panel-view"
import { EvidenceArea } from "@/features/evidence/views/evidence-area"
import { OrderRoomView } from "@/features/orders/views/order-room-view"

const Pending = ({ children }: { children: string }) => (
  <p className="text-sm text-muted-foreground">Not built yet: {children}</p>
)

/** The order comes from the API, which answers only to its parties. */
export default async function OrderPage({ params }: PageProps<"/orders/[id]">) {
  const { id } = await params

  return (
    <OrderRoomView
      id={id}
      custody={<DepositView orderId={id} />}
      chat={<Pending>feature F-05 adds the messages.</Pending>}
      escrow={<EscrowPanelView orderId={id} />}
      evidence={<EvidenceArea orderId={id} />}
    />
  )
}

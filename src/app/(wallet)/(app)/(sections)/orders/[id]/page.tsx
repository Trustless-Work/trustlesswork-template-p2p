import { CancelOrderView } from "@/features/cancellation/views/cancel-order-view"
import { DeadlineView } from "@/features/cancellation/views/deadline-view"
import { PayingWarningView } from "@/features/cancellation/views/paying-warning-view"
import { ChatPanel } from "@/features/chat/views/chat-panel"
import { DepositView } from "@/features/custody/views/deposit-view"
import { EscrowPanelView } from "@/features/custody/views/escrow-panel-view"
import { EvidenceArea } from "@/features/evidence/views/evidence-area"
import { PaymentReceipts } from "@/features/evidence/views/payment-receipts"
import { OrderRoomView } from "@/features/orders/views/order-room-view"
import { PaymentView } from "@/features/payment/views/payment-view"

/** The order comes from the API, which answers only to its parties. */
export default async function OrderPage({ params }: PageProps<"/orders/[id]">) {
  const { id } = await params

  return (
    <OrderRoomView
      id={id}
      custody={<DepositView orderId={id} />}
      payment={
        <PaymentView
          orderId={id}
          receipts={<PaymentReceipts orderId={id} />}
          warning={<PayingWarningView orderId={id} />}
        />
      }
      chat={<ChatPanel orderId={id} />}
      escrow={<EscrowPanelView orderId={id} />}
      evidence={<EvidenceArea orderId={id} />}
      deadline={<DeadlineView orderId={id} />}
      cancel={<CancelOrderView orderId={id} />}
    />
  )
}

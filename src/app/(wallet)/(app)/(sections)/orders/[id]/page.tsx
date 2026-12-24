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
      chat={<Pending>feature F-05 adds the messages.</Pending>}
      escrow={<Pending>feature F-04 shows the Trustless Work escrow.</Pending>}
    />
  )
}

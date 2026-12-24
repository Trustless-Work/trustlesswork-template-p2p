import { Figures } from "@/components/shared/figures"
import { Card } from "@/components/ui/card"
import { amountText, methodsText } from "@/helpers/trade-text.helper"

import type { OrderDetail } from "../schemas/order-response.schema"

/** Fixed since the order exists (BR-07). */
export const OrderConditions = ({ order }: { order: OrderDetail }) => {
  const { assetCode, fiatCurrency, role } = order
  const nameOf = ({ displayName, shortAddress }: OrderDetail["buyer"]) =>
    displayName ? `${displayName} · ${shortAddress}` : shortAddress
  const you = (side: string) => (role === side ? " (you)" : "")
  const asset = (amount: typeof order.assetAmount) =>
    amountText(amount, assetCode)

  return (
    <Card>
      <h2 className="label-mono text-muted-foreground">Conditions</h2>
      <Figures
        rows={[
          { label: `Buyer${you("buyer")}`, value: nameOf(order.buyer) },
          { label: `Seller${you("seller")}`, value: nameOf(order.seller) },
          { label: "In escrow", value: asset(order.assetAmount) },
          { label: "Price", value: amountText(order.price, fiatCurrency) },
          {
            label: "The buyer pays",
            value: amountText(order.fiatAmount, fiatCurrency),
          },
          {
            label: "Payment method",
            value: methodsText([order.paymentMethodCode]),
          },
          { label: "Time to pay", value: `${order.paymentWindowMinutes} min` },
          {
            label: `Trustless Work fee, ${order.protocolFeePercent} %`,
            value: asset(order.protocolFee),
          },
          {
            label: `Platform fee, ${order.platformFeePercent} %`,
            value: asset(order.platformFee),
          },
          {
            label: "The buyer receives, estimated",
            value: asset(order.estimatedNetAmount),
          },
        ]}
      />
      <p className="text-sm text-muted-foreground">
        They cannot change. Both fees also apply if the {assetCode} returns to
        the seller.
      </p>
    </Card>
  )
}

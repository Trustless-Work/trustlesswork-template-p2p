import { Figures } from "@/components/shared/figures"
import { formatAmount } from "@/domain/money"
import type { DecimalAmount } from "@/types"

import type { PaymentDetails } from "../schemas/payment.schema"

/**
 * Which of the seller's accounts the buyer received (FR-004, OD-B09): the copy frozen in the order,
 * so the seller knows where to look for the money, how much and with what reference.
 */
export const ReceivedAccount = ({ details }: { details: PaymentDetails }) => (
  <div className="flex flex-col gap-3">
    <h3 className="font-medium">
      The buyer pays into your {details.methodLabel} account
    </h3>
    <div className="rounded-control border p-4">
      <Figures
        rows={[
          ...details.fields,
          {
            label: "Amount",
            value: `${formatAmount(details.fiatAmount as DecimalAmount)} ${details.fiatCurrency}`,
          },
          { label: "Reference", value: details.reference },
        ]}
      />
    </div>
  </div>
)

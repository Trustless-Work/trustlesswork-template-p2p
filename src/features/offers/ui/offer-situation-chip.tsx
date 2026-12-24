import { Chip } from "@/components/ui/chip"
import type { OfferSituation } from "@/domain/offer"

const CHIPS = {
  ACTIVE: { label: "Active", dot: "primary" },
  SOLD_OUT: { label: "Sold out", dot: "muted-outline" },
  WITHDRAWN: { label: "Withdrawn", dot: "muted" },
} as const satisfies Record<OfferSituation, object>

export const OfferSituationChip = ({
  situation,
}: {
  situation: OfferSituation
}) => {
  const { label, dot } = CHIPS[situation]
  return <Chip dot={dot}>{label}</Chip>
}

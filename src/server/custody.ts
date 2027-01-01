import "server-only"

import { Prisma } from "@/generated/prisma/client"
import { db } from "@/lib/db"
import { readLandedInvocation } from "@/lib/stellar-network"

/** Where a party's step landed against the deposit that gave the order custody (FR-006, FR-036). */
export type CustodyPlace =
  /** The order has no custody proof yet (or never will: cancelled, expired). */
  | "no_custody"
  /** It landed before custody began: the order never allowed it. */
  | "before"
  | "after"
  /** It shares custody's ledger and the network's order in it is not readable yet. */
  | "unknown"

interface Landed {
  readonly txHash: string
  readonly ledgerSeq: number
}

/**
 * Where custody began, from what is recorded: the `DEPOSIT` row whose running sum, in ledger order,
 * reached the order's amount; else the custody proof's fund. The deposits of that ledger are kept,
 * so a step in the same ledger is placed by the network's application order.
 */
async function custodyOf(orderId: string) {
  const proof = await db.orderTransition.findFirst({
    where: { orderId, reason: "DEPOSIT_VERIFIED" },
    select: {
      order: { select: { assetAmount: true } },
      escrowTransaction: { select: { txHash: true, ledgerSeq: true } },
    },
  })
  if (!proof) return null
  const rows = await db.moneyMovement.findMany({
    where: { orderId, kind: "DEPOSIT" },
    select: { txHash: true, ledgerSeq: true, amount: true },
    orderBy: { ledgerSeq: "asc" },
  })
  const amount = proof.order.assetAmount
  let sum = new Prisma.Decimal(0)
  for (const row of rows) {
    sum = sum.plus(row.amount)
    if (sum.gte(amount)) {
      const ledgerSeq = Number(row.ledgerSeq)
      const before = rows.filter((other) => Number(other.ledgerSeq) < ledgerSeq)
      return {
        ledgerSeq,
        prior: before.reduce(
          (total, { amount: a }) => total.plus(a),
          new Prisma.Decimal(0)
        ),
        amount,
        deposits: rows.filter((other) => Number(other.ledgerSeq) === ledgerSeq),
      }
    }
  }
  const fund = proof.escrowTransaction
  if (!fund || fund.ledgerSeq === null) return null
  // No rows reach the amount (written later, or cut): the proof's fund gave custody.
  return {
    ledgerSeq: Number(fund.ledgerSeq),
    prior: new Prisma.Decimal(0),
    amount: new Prisma.Decimal(0),
    deposits: [{ txHash: fund.txHash, amount: new Prisma.Decimal(0) }],
  }
}

/**
 * A step against custody (review of F-05 T003): a step that landed before the deposit that gave
 * custody was sent in `CREATED` and the order never allowed it, whatever its state now. In the same
 * ledger the network's application order decides (RPC, else Horizon), as between two steps; the
 * crossing deposit is the one whose running sum, in that order, reaches the amount.
 */
export async function placeAgainstCustody(
  orderId: string,
  step: Landed
): Promise<CustodyPlace> {
  const custody = await custodyOf(orderId)
  if (!custody) return "no_custody"
  if (step.ledgerSeq < custody.ledgerSeq) return "before"
  if (step.ledgerSeq > custody.ledgerSeq) return "after"
  try {
    const { applicationOrder } = await readLandedInvocation(step.txHash)
    const deposits = await Promise.all(
      custody.deposits.map(async (deposit) => ({
        ...deposit,
        at: (await readLandedInvocation(deposit.txHash)).applicationOrder,
      }))
    )
    deposits.sort((a, b) => a.at - b.at)
    let sum = custody.prior
    const crossing =
      deposits.find((deposit) => {
        sum = sum.plus(deposit.amount)
        return sum.gte(custody.amount)
      }) ?? deposits[deposits.length - 1]
    return applicationOrder < crossing.at ? "before" : "after"
  } catch {
    return "unknown"
  }
}

/** The ledger where custody began, from what is recorded; null with no custody proof yet. */
export async function custodyLedgerOf(orderId: string): Promise<number | null> {
  return (await custodyOf(orderId))?.ledgerSeq ?? null
}

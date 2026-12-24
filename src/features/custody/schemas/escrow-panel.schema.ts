import { z } from "zod"

import { isDecimalAmount } from "@/types"

const amount = z.string().refine(isDecimalAmount)

export const ESCROW_PARTIES = [
  "buyer",
  "seller",
  "platform",
  "arbiter",
  "settlementResolver",
  "admin",
  "unknown",
] as const
export type EscrowParty = (typeof ESCROW_PARTIES)[number]

const party = z.enum(ESCROW_PARTIES)

export const ESCROW_ROLES = [
  "approver",
  "serviceProvider",
  "releaseSigner",
  "disputeResolver",
  "receiver",
  "platform",
  "admin",
  "observer",
] as const
export type EscrowRole = (typeof ESCROW_ROLES)[number]

/** `GET /api/orders/[id]/escrow`. Its text comes from the chain: show it as text only. */
export const escrowPanelSchema = z.discriminatedUnion("exists", [
  z.object({ exists: z.literal(false) }),
  z.object({
    exists: z.literal(true),
    contractId: z.string(),
    assetCode: z.string(),
    status: z.string(),
    amount,
    balance: amount,
    milestone: z.object({
      description: z.string(),
      status: z.string(),
      approved: z.boolean(),
    }),
    roles: z.array(
      z.object({
        role: z.enum(ESCROW_ROLES),
        address: z.string(),
        name: party,
      })
    ),
    deposits: z.array(
      z.object({
        from: z.string(),
        fromName: party,
        amount,
        txHash: z.string(),
        at: z.string(),
      })
    ),
    depositsHasMore: z.boolean(),
    viewerUrl: z.url({ protocol: /^https$/ }),
    explorerUrl: z.url({ protocol: /^https$/ }),
  }),
])
export type EscrowPanel = z.infer<typeof escrowPanelSchema>
export type LiveEscrow = Extract<EscrowPanel, { exists: true }>

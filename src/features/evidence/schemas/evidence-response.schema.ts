import { z } from "zod"

import { EVIDENCE_CONTEXTS, EVIDENCE_KINDS } from "@/domain/evidence"
import { ORDER_ROLES } from "@/domain/order"

export const evidenceItemSchema = z.object({
  id: z.string(),
  context: z.enum(EVIDENCE_CONTEXTS),
  kind: z.enum(EVIDENCE_KINDS),
  author: z.object({
    role: z.enum(ORDER_ROLES),
    displayName: z.string().nullable(),
    shortAddress: z.string(),
  }),
  createdAt: z.string(),
  text: z.string().nullable(),
  file: z
    .object({
      name: z.string(),
      mimeType: z.string(),
      sizeBytes: z.number().int().nonnegative(),
      sha256: z.string(),
    })
    .nullable(),
})

export const evidenceListSchema = z.object({
  items: z.array(evidenceItemSchema),
  canAdd: z.array(
    z.object({
      context: z.enum(EVIDENCE_CONTEXTS),
      kinds: z.array(z.enum(EVIDENCE_KINDS)),
      filesLeft: z.number().int().nonnegative(),
      textsLeft: z.object({
        BANK_REFERENCE: z.number().int().nonnegative().optional(),
        NOTE: z.number().int().nonnegative().optional(),
      }),
    })
  ),
})

export type EvidenceItem = z.infer<typeof evidenceItemSchema>
export type EvidenceList = z.infer<typeof evidenceListSchema>

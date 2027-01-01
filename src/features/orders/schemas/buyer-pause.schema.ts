import { z } from "zod"

/**
 * `GET /api/me` (cancellation-api.md §3): until when the user cannot buy (OD-B24), in UTC. Absent
 * on a server without the pause, which means no pause.
 */
export const buyerPauseSchema = z.object({
  buyerPausedUntil: z.iso.datetime({ offset: true }).nullable().optional(),
})

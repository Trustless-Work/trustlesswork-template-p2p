import { z } from "zod"

import { isEntityId } from "@/types"

/** The last id of the page before. */
export const cursorSchema = z.string().refine(isEntityId).optional()

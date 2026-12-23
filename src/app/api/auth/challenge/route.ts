import { z } from "zod"

import { parseBody } from "@/lib/api/parse-body"
import { assertSameOrigin } from "@/lib/api/same-origin"
import { withRequest } from "@/lib/api/with-request"
import { createChallenge } from "@/lib/auth/challenge"
import { isValidAccountAddress } from "@/lib/auth/wallet-signature"

const bodySchema = z.object({
  address: z.string().refine(isValidAccountAddress),
})

/** Public: the first step of sign-in. */
export const POST = withRequest(
  { action: "auth.challenge", entityType: "AuthChallenge" },
  async (request, _context: RouteContext<"/api/auth/challenge">, { audit }) => {
    assertSameOrigin(request)
    const { address } = await parseBody(request, bodySchema)

    const { id, message } = await createChallenge(address)
    audit.setEntity(id)

    return Response.json({ challengeId: id, message }, { status: 201 })
  }
)

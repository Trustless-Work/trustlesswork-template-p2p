import type { NextRequest } from "next/server"

import { contentDisposition } from "@/lib/api/content-disposition"
import { withRequest } from "@/lib/api/with-request"
import { requireSession } from "@/lib/auth/session"
import { openEvidenceFile } from "@/server/evidence"
import { toOrderId } from "@/server/orders"

/**
 * One file, streamed. Never cached, never type-guessed, and sandboxed: a file cannot run in the
 * origin of the app (FR-020). The storage key never leaves the server (FR-021).
 */
export const GET = withRequest<
  RouteContext<"/api/orders/[id]/evidence/[evidenceId]">,
  NextRequest
>(
  { action: "evidence.read", entityType: "Evidence" },
  async (request, { params }, scope) => {
    const session = await requireSession(request)
    const { id, evidenceId } = await params
    const file = await openEvidenceFile(
      session,
      toOrderId(id),
      evidenceId,
      scope
    )

    return new Response(file.body, {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(file.sizeBytes),
        "Content-Disposition": contentDisposition(
          file.mimeType === "application/pdf" ? "attachment" : "inline",
          file.name
        ),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cache-Control": "private, no-store",
      },
    })
  }
)

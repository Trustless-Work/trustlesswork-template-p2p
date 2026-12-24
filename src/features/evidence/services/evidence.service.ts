import type { EvidenceContext, EvidenceTextKind } from "@/domain/evidence"
import { http, HttpError, type HttpErrorKind } from "@/lib/http"

import {
  type EvidenceItem,
  evidenceItemSchema,
  type EvidenceList,
  evidenceListSchema,
} from "../schemas/evidence-response.schema"

const evidencePath = (orderId: string) =>
  `/api/orders/${encodeURIComponent(orderId)}/evidence`

/** The address of one file: the API checks permission on every request. */
export const evidenceFileUrl = (orderId: string, evidenceId: string) =>
  `${evidencePath(orderId)}/${encodeURIComponent(evidenceId)}`

export async function listEvidence(
  orderId: string,
  signal?: AbortSignal
): Promise<EvidenceList> {
  return evidenceListSchema.parse(
    await http.get(evidencePath(orderId), { signal })
  )
}

export async function submitText(
  orderId: string,
  context: EvidenceContext,
  body: { kind: EvidenceTextKind; text: string }
): Promise<EvidenceItem> {
  const path = `${evidencePath(orderId)}?context=${context}`
  return evidenceItemSchema.parse(await http.post(path, body))
}

const KIND_BY_STATUS: Readonly<Record<number, HttpErrorKind>> = {
  400: "validation",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "client",
  415: "client",
  422: "validation",
}

function errorOf(request: XMLHttpRequest): HttpError {
  let code: string | undefined
  try {
    const body = JSON.parse(request.responseText) as { code?: unknown }
    if (typeof body.code === "string") code = body.code
  } catch {
    // Not JSON: only the status is known.
  }
  const { status } = request
  return new HttpError(`Request failed with status ${status}`, {
    kind: KIND_BY_STATUS[status] ?? (status >= 500 ? "server" : "client"),
    status,
    code,
  })
}

/**
 * `fetch` cannot report upload progress, so a file goes with `XMLHttpRequest` (research). A lost
 * connection rejects with kind `network`: the file may or may not have been saved.
 */
export function uploadFile(
  orderId: string,
  context: EvidenceContext,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal
): Promise<EvidenceItem> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("POST", `${evidencePath(orderId)}?context=${context}`)
    request.setRequestHeader("Accept", "application/json")
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total)
    }
    request.onload = () => {
      if (request.status !== 201) return reject(errorOf(request))
      try {
        resolve(evidenceItemSchema.parse(JSON.parse(request.responseText)))
      } catch (cause) {
        reject(
          new HttpError("The response is not valid", {
            kind: "invalid_response",
            status: request.status,
            cause,
          })
        )
      }
    }
    const lost = () =>
      reject(
        new HttpError("The server could not be reached", {
          kind: "network",
          status: null,
        })
      )
    request.onerror = lost
    request.ontimeout = lost
    request.onabort = lost
    signal?.addEventListener("abort", () => request.abort(), { once: true })

    const body = new FormData()
    body.append("file", file)
    request.send(body)
  })
}

import "server-only"

import { createHash } from "node:crypto"

import { z } from "zod"

import {
  cleanFileName,
  detectFileType,
  EVIDENCE_CONTEXTS,
  type EvidenceContext,
  type EvidenceKind,
  type EvidenceReader,
  type EvidenceTextKind,
  type FileProblem,
  filesLeft,
  findFileProblem,
  findSubmitProblem,
  kindsFor,
  MAX_FILE_BYTES,
  MAX_FILES,
  type SubmitProblem,
  TEXT_LIMITS,
} from "@/domain/evidence"
import type { OrderRole, OrderState } from "@/domain/order"
import { findTextProblem, toPlainText } from "@/domain/plain-text"
import type { Prisma } from "@/generated/prisma/client"
import { shortenAddress } from "@/helpers/stellar.helper"
import { ApiError } from "@/lib/api/api-error"
import { writeAuditLog } from "@/lib/api/audit-log"
import { parseQuery } from "@/lib/api/parse-body"
import { readLimitedBody } from "@/lib/api/read-limited-body"
import type { RequestScope } from "@/lib/api/with-request"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { decrypt, encrypt, type EncryptionContext } from "@/lib/encryption"
import { describeError } from "@/lib/logger"
import { putObject, removeObject, StorageUnavailableError } from "@/lib/storage"

/** The file plus its multipart headers. */
const MULTIPART_CAP = MAX_FILE_BYTES + 64 * 1024
const JSON_CAP = 16 * 1024

export interface EvidenceItem {
  readonly id: string
  readonly context: EvidenceContext
  readonly kind: EvidenceKind
  readonly author: {
    readonly role: OrderRole
    readonly displayName: string | null
    readonly shortAddress: string
  }
  readonly createdAt: string
  readonly text: string | null
  readonly file: {
    readonly name: string
    readonly mimeType: string
    readonly sizeBytes: number
    readonly sha256: string
  } | null
}

export interface CanAdd {
  readonly context: EvidenceContext
  readonly kinds: readonly EvidenceKind[]
  readonly filesLeft: number
}

export interface EvidenceList {
  readonly items: readonly EvidenceItem[]
  readonly canAdd: readonly CanAdd[]
}

type Submission =
  | {
      readonly kind: "FILE"
      readonly bytes: Uint8Array
      readonly name: string
      readonly mimeType: string
      readonly sha256: string
    }
  | { readonly kind: EvidenceTextKind; readonly text: string }

interface Access {
  readonly orderId: string
  readonly reader: EvidenceReader
  readonly buyerId: string
  readonly state: OrderState
  readonly dispute: {
    readonly id: string
    readonly decidedAt: Date | null
  } | null
}

const SUBMIT_PROBLEMS: Readonly<
  Record<SubmitProblem, { status: number; message: string }>
> = {
  EVIDENCE_NOT_ALLOWED: {
    status: 403,
    message: "You cannot add this evidence to this order",
  },
  ORDER_STATE_NOT_ALLOWED: {
    status: 409,
    message: "This evidence cannot be added to the order now",
  },
}

const FILE_PROBLEMS: Readonly<
  Record<FileProblem, { status: number; message: string }>
> = {
  FILE_EMPTY: { status: 422, message: "The file is empty" },
  FILE_TYPE_NOT_ALLOWED: {
    status: 415,
    message: "Use a JPEG, PNG, WebP or PDF file",
  },
  FILE_TYPE_MISMATCH: {
    status: 415,
    message: "The name or type of the file does not match its content",
  },
  FILE_INCOMPLETE: {
    status: 422,
    message: "The file is incomplete or damaged",
  },
}

const contextQuery = z.object({ context: z.enum(EVIDENCE_CONTEXTS) })
const textBody = z.object({
  kind: z.enum(["BANK_REFERENCE", "NOTE"]),
  text: z.string(),
})

const AUTHOR = {
  submittedBy: { select: { displayName: true, walletAddress: true } },
} satisfies Prisma.EvidenceInclude

type EvidenceRecord = Prisma.EvidenceGetPayload<{ include: typeof AUTHOR }>

/** SHA-256 of the exact bytes stored, as 64 lowercase hex characters (`Evidence.sha256`, FR-009). */
export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

const invalid = (field: string) =>
  new ApiError(400, "VALIDATION_FAILED", `The request is not valid: ${field}`)

const textContext = (ownerId: string): EncryptionContext => ({
  table: "Evidence",
  field: "textCiphertext",
  ownerId,
})

const isOpen = (dispute: Access["dispute"]) =>
  dispute !== null && dispute.decidedAt === null

/**
 * Parties always; the arbiter once the order is or was disputed, as `findOrder` (OD-B06). The same
 * 404 for an order that does not exist and one this person cannot read (FR-019).
 */
async function readAccess(
  { userId, isArbiter }: AuthSession,
  orderId: string
): Promise<Access> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: {
      state: true,
      buyerId: true,
      sellerId: true,
      dispute: { select: { id: true, decidedAt: true } },
      transitions: {
        where: { toState: "IN_DISPUTE" },
        select: { id: true },
        take: 1,
      },
    },
  })
  const reader: EvidenceReader | null = !order
    ? null
    : order.buyerId === userId
      ? "buyer"
      : order.sellerId === userId
        ? "seller"
        : isArbiter && order.transitions.length > 0
          ? "arbiter"
          : null
  if (!order || !reader) {
    throw new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
  }

  return {
    orderId,
    reader,
    buyerId: order.buyerId,
    state: order.state,
    dispute: order.dispute,
  }
}

function assertCanSubmit(
  context: EvidenceContext,
  { reader, state, dispute }: Pick<Access, "reader" | "state" | "dispute">
): void {
  const problem = findSubmitProblem({
    context,
    reader,
    state,
    disputeOpen: isOpen(dispute),
  })
  if (!problem) return
  const { status, message } = SUBMIT_PROBLEMS[problem]
  throw new ApiError(status, problem, message)
}

function countFiles(
  client: Pick<Prisma.TransactionClient, "evidence">,
  orderId: string,
  userId: string,
  context: EvidenceContext
): Promise<number> {
  return client.evidence.count({
    where: { orderId, submittedById: userId, context, kind: "FILE" },
  })
}

async function assertFileLeft(
  client: Pick<Prisma.TransactionClient, "evidence">,
  orderId: string,
  userId: string,
  context: EvidenceContext
): Promise<void> {
  if ((await countFiles(client, orderId, userId, context)) >= MAX_FILES) {
    throw new ApiError(
      409,
      "EVIDENCE_LIMIT_REACHED",
      `You already added ${MAX_FILES} files here`
    )
  }
}

function bodyTypeOf(request: Request): "file" | "text" {
  const type = (request.headers.get("content-type") ?? "").toLowerCase()
  if (type.startsWith("multipart/form-data")) return "file"
  if (type.startsWith("application/json")) return "text"
  throw new ApiError(415, "UNSUPPORTED_BODY", "Send one file or one text")
}

async function readFile(request: Request): Promise<Submission> {
  const body = await readLimitedBody(request, MULTIPART_CAP)
  const form = await new Response(body, {
    headers: { "content-type": request.headers.get("content-type") ?? "" },
  })
    .formData()
    .catch(() => null)
  const files = form?.getAll("file") ?? []
  const [file] = files
  if (files.length !== 1 || !(file instanceof File)) {
    throw new ApiError(400, "FILE_MISSING", "Send exactly one file")
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new ApiError(413, "FILE_TOO_LARGE", "The file is larger than allowed")
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const problem = findFileProblem(bytes, file.name, file.type)
  const type = detectFileType(bytes)
  if (problem || !type) {
    const code = problem ?? "FILE_TYPE_NOT_ALLOWED"
    const { status, message } = FILE_PROBLEMS[code]
    throw new ApiError(status, code, message)
  }

  return {
    kind: "FILE",
    bytes,
    name: cleanFileName(file.name, type),
    mimeType: type,
    sha256: hashBytes(bytes),
  }
}

async function readText(
  request: Request,
  context: EvidenceContext
): Promise<Submission> {
  const body = await readLimitedBody(request, JSON_CAP)
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder().decode(body))
  } catch {
    throw invalid("body")
  }

  const parsed = textBody.safeParse(json)
  if (!parsed.success) {
    const fields = parsed.error.issues.map(({ path }) => path.join("."))
    throw invalid([...new Set(fields)].join(", ") || "body")
  }
  const { kind } = parsed.data
  if (!kindsFor(context).includes(kind)) throw invalid("kind")

  const text = toPlainText(parsed.data.text)
  if (findTextProblem(text, TEXT_LIMITS[kind])) throw invalid("text")
  return { kind, text }
}

async function storeFile(bytes: Uint8Array, mimeType: string): Promise<string> {
  try {
    return await putObject(bytes, mimeType)
  } catch (error) {
    if (!(error instanceof StorageUnavailableError)) throw error
    throw new ApiError(
      503,
      "STORAGE_UNAVAILABLE",
      "Files cannot be stored now. Try again later",
      { cause: error }
    )
  }
}

function toItem(evidence: EvidenceRecord, buyerId: string): EvidenceItem {
  const isFile = evidence.kind === "FILE"
  return {
    id: evidence.id,
    context: evidence.context,
    kind: evidence.kind,
    author: {
      role: evidence.submittedById === buyerId ? "buyer" : "seller",
      displayName: evidence.submittedBy.displayName,
      shortAddress: shortenAddress(evidence.submittedBy.walletAddress),
    },
    createdAt: evidence.createdAt.toISOString(),
    text:
      !isFile && evidence.textCiphertext
        ? decrypt(evidence.textCiphertext, textContext(evidence.submittedById))
        : null,
    // The `evidence_shape_valid` check guarantees these columns for a file.
    file: isFile
      ? {
          name: evidence.fileName ?? "",
          mimeType: evidence.mimeType ?? "",
          sizeBytes: evidence.sizeBytes ?? 0,
          sha256: evidence.sha256 ?? "",
        }
      : null,
  }
}

/**
 * Writes the row and its audit entry together, under the order lock, after checking role, state,
 * open dispute and count again: they may have changed while the file was uploading. The order row is
 * only locked and read (`moveOrder` is its only writer).
 */
function record(
  session: AuthSession,
  { orderId, reader }: Access,
  context: EvidenceContext,
  submission: Submission,
  storageKey: string | null,
  requestId: string
): Promise<EvidenceRecord> {
  return db.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ state: OrderState }[]>`
      SELECT "state" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`
    const dispute = await tx.dispute.findUnique({
      where: { orderId },
      select: { id: true, decidedAt: true },
    })
    assertCanSubmit(context, { reader, state: locked.state, dispute })
    if (submission.kind === "FILE") {
      await assertFileLeft(tx, orderId, session.userId, context)
    }

    const evidence = await tx.evidence.create({
      data: {
        orderId,
        disputeId: context === "DISPUTE" ? (dispute?.id ?? null) : null,
        submittedById: session.userId,
        context,
        kind: submission.kind,
        ...(submission.kind === "FILE"
          ? {
              storageKey,
              fileName: submission.name,
              mimeType: submission.mimeType,
              sizeBytes: submission.bytes.byteLength,
              sha256: submission.sha256,
            }
          : {
              textCiphertext: encrypt(
                submission.text,
                textContext(session.userId)
              ),
            }),
      },
      include: AUTHOR,
    })

    await writeAuditLog(
      {
        requestId,
        action: "evidence.submit",
        entityType: "Evidence",
        entityId: evidence.id,
        actor: { role: reader, id: session.userId },
        outcome: "SUCCESS",
        errorCode: null,
        metadata: {
          orderId,
          context,
          kind: submission.kind,
          ...(submission.kind === "FILE" && {
            mimeType: submission.mimeType,
            sizeBytes: submission.bytes.byteLength,
          }),
        },
      },
      tx
    )
    return evidence
  })
}

/**
 * After a failed save of a stored file. A connection lost while committing leaves the outcome
 * unknown, so the row is looked up first: recorded evidence is never deleted (OD-T21). The object is
 * removed only when the row certainly does not exist (FR-014). The original error is the answer.
 */
async function settleFailedSave(
  storageKey: string,
  orderId: string,
  log: RequestScope["log"]
): Promise<void> {
  let recorded: { id: string } | null
  try {
    recorded = await db.evidence.findUnique({
      where: { storageKey },
      select: { id: true },
    })
  } catch (lookupError) {
    log.error("evidence.orphan_object", {
      storageKey,
      orderId,
      reason: "unverified",
      ...describeError(lookupError),
    })
    return
  }

  if (recorded) {
    // Committed with its audit entry: the answer was lost, not the evidence.
    log.warn("evidence.commit_unknown_recorded", {
      evidenceId: recorded.id,
      orderId,
    })
    return
  }

  try {
    await removeObject(storageKey)
  } catch (removeError) {
    log.error("evidence.orphan_object", {
      storageKey,
      orderId,
      ...describeError(removeError),
    })
  }
}

/** B-5, B-8, S-7. Checks in the order of `contracts/evidence-api.md`. */
export async function submitEvidence(
  session: AuthSession,
  orderId: string,
  request: Request,
  scope: RequestScope
): Promise<EvidenceItem> {
  const { audit, requestId } = scope
  const access = await readAccess(session, orderId)
  audit.setActor({ role: access.reader, id: session.userId })
  audit.addMetadata({ orderId })

  const { context } = parseQuery(request, contextQuery)
  audit.addMetadata({ context })
  assertCanSubmit(context, access)

  const bodyType = bodyTypeOf(request)
  if (bodyType === "file") {
    await assertFileLeft(db, orderId, session.userId, context)
  }
  const submission =
    bodyType === "file"
      ? await readFile(request)
      : await readText(request, context)
  audit.addMetadata({ kind: submission.kind })

  // A file is stored before the transaction: no lock is held while storage answers.
  const storageKey =
    submission.kind === "FILE"
      ? await storeFile(submission.bytes, submission.mimeType)
      : null

  let evidence: EvidenceRecord
  try {
    evidence = await record(
      session,
      access,
      context,
      submission,
      storageKey,
      requestId
    )
    audit.recordedInTransaction()
  } catch (error) {
    if (storageKey !== null)
      await settleFailedSave(storageKey, orderId, scope.log)
    throw error
  }
  audit.setEntity(evidence.id)
  return toItem(evidence, access.buyerId)
}

/** Every item of the order, oldest first, and what this person can still add. */
export async function listEvidence(
  session: AuthSession,
  orderId: string
): Promise<EvidenceList> {
  const access = await readAccess(session, orderId)
  const records = await db.evidence.findMany({
    where: { orderId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: AUTHOR,
  })

  const canAdd: CanAdd[] = []
  for (const context of EVIDENCE_CONTEXTS) {
    const problem = findSubmitProblem({
      context,
      reader: access.reader,
      state: access.state,
      disputeOpen: isOpen(access.dispute),
    })
    if (problem) continue
    const submitted = await countFiles(db, orderId, session.userId, context)
    canAdd.push({
      context,
      kinds: kindsFor(context),
      filesLeft: filesLeft(submitted),
    })
  }

  return {
    items: records.map((evidence) => toItem(evidence, access.buyerId)),
    canAdd,
  }
}

import "server-only"

import { z } from "zod"

import {
  CHAT_PAGE_SIZE,
  CHAT_POLL_SECONDS,
  CHAT_RATE,
  CHAT_TEXT_LIMITS,
  canReadChat,
  canWriteChat,
  type ChatReader,
  chatWaitSeconds,
} from "@/domain/chat"
import type { OrderRole, OrderState } from "@/domain/order"
import { findTextProblem, toPlainText } from "@/domain/plain-text"
import type { Prisma } from "@/generated/prisma/client"
import { shortenAddress } from "@/helpers/stellar.helper"
import { ApiError } from "@/lib/api/api-error"
import { parseQuery } from "@/lib/api/parse-body"
import { readLimitedBody } from "@/lib/api/read-limited-body"
import type { RequestScope } from "@/lib/api/with-request"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { isEntityId } from "@/types"

/** Contract §4: a larger body is `413` before it is read. */
const BODY_CAP = 16 * 1024

export interface ChatItem {
  readonly id: string
  readonly author: {
    readonly role: OrderRole
    readonly displayName: string | null
    readonly shortAddress: string
  }
  readonly body: string
  readonly createdAt: string
}

export interface ChatPage {
  /** Oldest first, ordered by `(createdAt, id)`. */
  readonly messages: readonly ChatItem[]
  /** There are messages older than the first one of this page. */
  readonly hasOlder: boolean
  readonly canWrite: boolean
  readonly nextPollSeconds: number
}

export type PostResult =
  | { readonly outcome: "posted"; readonly message: ChatItem }
  | { readonly outcome: "rate_limited"; readonly retryAfterSeconds: number }

interface Access {
  readonly reader: ChatReader
  readonly buyerId: string
  readonly state: OrderState
}

const cursor = z.string().refine(isEntityId).optional()

const pageQuery = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(CHAT_PAGE_SIZE)
      .default(CHAT_PAGE_SIZE),
    before: cursor,
    after: cursor,
  })
  .superRefine(({ before, after }, context) => {
    if (!before || !after) return
    for (const path of ["before", "after"]) {
      context.addIssue({ code: "custom", path: [path], message: "Use one" })
    }
  })

const messageBody = z.object({ body: z.string() })

const AUTHOR = {
  author: { select: { displayName: true, walletAddress: true } },
} satisfies Prisma.ChatMessageInclude

type MessageRecord = Prisma.ChatMessageGetPayload<{ include: typeof AUTHOR }>

/** Newest first: the latest page and the pages before a message. */
const NEWEST_FIRST = [
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.ChatMessageOrderByWithRelationInput[]
const OLDEST_FIRST = [
  { createdAt: "asc" },
  { id: "asc" },
] satisfies Prisma.ChatMessageOrderByWithRelationInput[]

const invalid = (field: string) =>
  new ApiError(400, "VALIDATION_FAILED", `The request is not valid: ${field}`)

const notFound = () =>
  new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")

const closed = () =>
  new ApiError(
    409,
    "ORDER_STATE_NOT_ALLOWED",
    "This order is closed: its chat is read-only"
  )

/**
 * The parties in any state; the arbiter only while the order is `IN_DISPUTE` (FR-024). The same 404
 * for an order that does not exist and one this person cannot read.
 */
async function readAccess(
  { userId, isArbiter }: AuthSession,
  orderId: string
): Promise<Access> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: { state: true, buyerId: true, sellerId: true },
  })
  const reader: ChatReader | null = !order
    ? null
    : order.buyerId === userId
      ? "buyer"
      : order.sellerId === userId
        ? "seller"
        : isArbiter
          ? "arbiter"
          : null
  if (!order || !reader || !canReadChat(reader, order.state)) throw notFound()
  return { reader, buyerId: order.buyerId, state: order.state }
}

function toItem(message: MessageRecord, buyerId: string): ChatItem {
  return {
    id: message.id,
    author: {
      role: message.authorId === buyerId ? "buyer" : "seller",
      displayName: message.author.displayName,
      shortAddress: shortenAddress(message.author.walletAddress),
    },
    body: message.body,
    createdAt: message.createdAt.toISOString(),
  }
}

/** A cursor names a message of this order; any other id is refused. */
async function findCursor(
  orderId: string,
  id: string,
  field: "before" | "after"
): Promise<{ id: string; createdAt: Date }> {
  const found = await db.chatMessage.findFirst({
    where: { id, orderId },
    select: { id: true, createdAt: true },
  })
  if (!found) throw invalid(field)
  return found
}

/** Keyset on `(createdAt, id)`: rows before or after the cursor, ties broken by id. */
function beyond(
  { id, createdAt }: { id: string; createdAt: Date },
  side: "lt" | "gt"
): Prisma.ChatMessageWhereInput {
  return {
    OR: [
      { createdAt: { [side]: createdAt } },
      { createdAt, id: { [side]: id } },
    ],
  }
}

/**
 * FR-025, contract §4. No cursor: the latest page. `before`: the page just older than that
 * message. `after`: the messages newer than it (the poll). Each page is oldest first.
 */
export async function listMessages(
  session: AuthSession,
  orderId: string,
  request: Request
): Promise<ChatPage> {
  const access = await readAccess(session, orderId)
  const { limit, before, after } = parseQuery(request, pageQuery)
  const common = {
    canWrite: canWriteChat(access.reader, access.state),
    nextPollSeconds: CHAT_POLL_SECONDS,
  }

  if (after) {
    const from = await findCursor(orderId, after, "after")
    const rows = await db.chatMessage.findMany({
      where: { orderId, ...beyond(from, "gt") },
      orderBy: OLDEST_FIRST,
      take: limit,
      include: AUTHOR,
    })
    return {
      messages: rows.map((row) => toItem(row, access.buyerId)),
      // The cursor itself is older than this page.
      hasOlder: true,
      ...common,
    }
  }

  const until = before ? await findCursor(orderId, before, "before") : null
  const rows = await db.chatMessage.findMany({
    where: { orderId, ...(until && beyond(until, "lt")) },
    orderBy: NEWEST_FIRST,
    take: limit + 1,
    include: AUTHOR,
  })
  return {
    messages: rows
      .slice(0, limit)
      .reverse()
      .map((row) => toItem(row, access.buyerId)),
    hasOlder: rows.length > limit,
    ...common,
  }
}

async function readText(request: Request): Promise<string> {
  const raw = await readLimitedBody(request, BODY_CAP)
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder().decode(raw))
  } catch {
    throw invalid("body")
  }
  const parsed = messageBody.safeParse(json)
  if (!parsed.success) throw invalid("body")

  const text = toPlainText(parsed.data.body)
  if (findTextProblem(text, CHAT_TEXT_LIMITS)) throw invalid("body")
  return text
}

/**
 * FR-021–FR-023, FR-027. Under the order lock: the state is checked again, the author's messages of
 * the last minute are counted, and the time is taken.
 *
 * The time is read after the lock and kept above the order's last message, so `createdAt` grows in
 * the order the messages commit. A message that commits after a poll therefore always sorts after
 * every message that poll saw, and `after` cannot skip it. (`now()`, the column default, is the
 * start of the transaction: it can be older than a message committed while this one waited.)
 *
 * The text is never logged or audited.
 */
export async function postMessage(
  session: AuthSession,
  orderId: string,
  request: Request,
  { audit }: Pick<RequestScope, "audit">
): Promise<PostResult> {
  const access = await readAccess(session, orderId)
  audit.setActor({ role: access.reader, id: session.userId })
  audit.addMetadata({ orderId })
  if (access.reader === "arbiter") {
    throw new ApiError(
      403,
      "ACTOR_NOT_ALLOWED",
      "The arbiter reads the chat and cannot write in it"
    )
  }
  if (!canWriteChat(access.reader, access.state)) throw closed()

  const body = await readText(request)

  const result = await db.$transaction(async (tx): Promise<PostResult> => {
    const [locked] = await tx.$queryRaw<{ state: OrderState }[]>`
      SELECT "state" FROM "Order" WHERE "id" = ${orderId}::uuid FOR UPDATE`
    if (!canWriteChat(access.reader, locked.state)) throw closed()

    const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AS "now"`
    const recent = await tx.chatMessage.findMany({
      where: {
        orderId,
        authorId: session.userId,
        createdAt: { gt: new Date(now.getTime() - CHAT_RATE.seconds * 1000) },
      },
      orderBy: { createdAt: "desc" },
      take: CHAT_RATE.messages,
      select: { createdAt: true },
    })
    const wait = chatWaitSeconds(
      recent.map(({ createdAt }) => createdAt),
      now
    )
    if (wait !== null)
      return { outcome: "rate_limited", retryAfterSeconds: wait }

    const last = await tx.chatMessage.findFirst({
      where: { orderId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    })
    const createdAt = new Date(
      Math.max(now.getTime(), (last?.createdAt.getTime() ?? 0) + 1)
    )
    const message = await tx.chatMessage.create({
      data: { orderId, authorId: session.userId, body, createdAt },
      include: AUTHOR,
    })
    return { outcome: "posted", message: toItem(message, access.buyerId) }
  })

  if (result.outcome === "posted") audit.setEntity(result.message.id)
  return result
}

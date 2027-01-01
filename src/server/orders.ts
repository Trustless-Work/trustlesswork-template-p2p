import "server-only"

import {
  calculateFiatAmount,
  calculateSettlement,
  PROTOCOL_FEE_PERCENT,
} from "@/domain/money"
import { PAUSE_LOOKBACK_MS, pausedUntil } from "@/domain/buyer-pause"
import type { MovementKind } from "@/domain/money-movements"
import { findTakeProblem, type TakeProblem } from "@/domain/offer"
import type { Actor, OrderRole, OrderState } from "@/domain/order"
import {
  actionsOf,
  areWalletsDistinct,
  deadlineOf,
  isFinalState,
  needsActionOf,
  NEXT_STEPS,
  type OrderAction,
  roleIn,
} from "@/domain/order-state-machine"
import {
  cancelResultOf,
  type ResultTransaction,
  type TradeResult,
  tradeResultOf,
} from "@/domain/trade-result"
import type { Offer, Order, Prisma } from "@/generated/prisma/client"
import type { ActorRole, TransitionReason } from "@/generated/prisma/enums"
import { toDecimalAmount } from "@/helpers/decimal.helper"
import { shortenAddress } from "@/helpers/stellar.helper"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import type { NewOrder } from "@/lib/schemas/new-order.schema"
import type { OrderFilters } from "@/lib/schemas/order-filters.schema"
import { readWallet } from "@/lib/stellar-network"
import {
  type DecimalAmount,
  isEntityId,
  isStellarAccountAddress,
} from "@/types"

import { reserveLiquidity } from "./offers"
import { insertOrder } from "./order-transitions"
import { copyDetailsForOrder, isPaidInAccount } from "./payment-accounts"

const PAGE_SIZE = 20

interface Trader {
  readonly displayName: string | null
  readonly shortAddress: string
}

/** Never with payment details: F-05 reveals them to the buyer in custody (OD-B09). */
interface OrderConditions {
  readonly id: string
  readonly state: OrderState
  readonly assetCode: string
  readonly assetAmount: DecimalAmount
  readonly fiatCurrency: string
  readonly fiatAmount: DecimalAmount
  readonly price: DecimalAmount
  readonly paymentMethodCode: string
  readonly createdAt: string
  /** Until when the current step waits. */
  readonly deadlineAt: string | null
}

export interface OrderSummary extends OrderConditions {
  readonly role: OrderRole
  readonly counterparty: Trader
  readonly needsAction: boolean
}

export interface InFlight {
  readonly id: string
  readonly action: "MARK_PAID" | "APPROVE_AND_RELEASE"
}

export interface OrderDetail extends OrderConditions {
  readonly role: Exclude<Actor, "platform">
  readonly buyer: Trader
  readonly seller: Trader
  readonly paymentWindowMinutes: number
  readonly protocolFeePercent: string
  readonly platformFeePercent: string
  readonly protocolFee: DecimalAmount
  readonly platformFee: DecimalAmount
  readonly estimatedNetAmount: DecimalAmount
  /** An accepted cancellation is returning the funds; false once the order is final. */
  readonly isSettling: boolean
  /** An operator reviews it (OD-B19, OD-B20): no action is offered meanwhile. */
  readonly isHeld: boolean
  readonly actions: readonly OrderAction[]
  readonly history: readonly {
    readonly sequence: number
    readonly toState: OrderState
    readonly actorRole: ActorRole
    readonly reason: TransitionReason
    readonly createdAt: string
    readonly txHash: string | null
  }[]
  /** For `COMPLETED` and `CANCELLED`, from the money rows (contract §5, F-06 contract §4). */
  readonly result: TradeResult | null
  /** The caller's own notice or release on its way (contract §5): the page follows it after a reload. */
  readonly inFlight: InFlight | null
  /** The clock of the server, for the countdown. */
  readonly now: string
}

export interface OrderPage {
  readonly orders: readonly OrderSummary[]
  readonly nextCursor: string | null
  readonly now: string
}

export interface OrderQuery extends OrderFilters {
  readonly needsAction?: boolean
  readonly cursor?: string
}

const TAKE_PROBLEMS: Readonly<Record<TakeProblem, string>> = {
  ARBITER_CANNOT_TRADE: "The arbiter cannot trade",
  OWN_OFFER: "You cannot accept your own offer",
  OFFER_WITHDRAWN: "This offer was withdrawn",
  OFFER_SOLD_OUT: "Nothing is left of this offer",
  AMOUNT_OUT_OF_LIMITS: "The amount is outside the limits of the offer",
  NOT_ENOUGH_LIQUIDITY: "The offer has less than this amount left",
}

const conflict = (code: string, message: string) =>
  new ApiError(409, code, message)

/** Never said to the other party of an offer: that a person is paused stays theirs (OD-B24). */
const OFFER_UNAVAILABLE = "This offer cannot take orders"

type Client = Prisma.TransactionClient | typeof db

/**
 * Until when the user cannot be the buyer of a new order (OD-B24, BR-10, FR-012), or null. From the
 * cancelled orders where they were the buyer, closed with a settlement time in the last 48 hours:
 * one query on indexed columns.
 */
export async function buyerPausedUntil(
  userId: string,
  now: Date,
  client: Client = db
): Promise<Date | null> {
  const cancelled = await client.order.findMany({
    where: {
      buyerId: userId,
      state: "CANCELLED",
      settlementIntentAt: { gt: new Date(now.getTime() - PAUSE_LOOKBACK_MS) },
    },
    select: {
      settlementIntentAt: true,
      transitions: {
        where: { toState: { in: ["IN_CUSTODY", "CANCELLED"] } },
        select: { toState: true, reason: true },
      },
    },
  })
  return pausedUntil(
    cancelled.map(({ settlementIntentAt, transitions }) => ({
      role: "buyer",
      reachedCustody: transitions.some(
        ({ toState }) => toState === "IN_CUSTODY"
      ),
      reason:
        transitions.find(({ toState }) => toState === "CANCELLED")?.reason ??
        "",
      settlementIntentAt,
    })),
    now
  )
}

/**
 * FR-012: nobody becomes the buyer of a new order while paused, whoever published the offer. The
 * taker who would be the buyer is told (`BUYER_PAUSED`); the taker of a paused person's buy offer
 * is told only that the offer cannot take orders.
 */
async function assertBuyerNotPaused(
  tx: Prisma.TransactionClient,
  buyerId: string,
  isTaker: boolean
): Promise<void> {
  if ((await buyerPausedUntil(buyerId, new Date(), tx)) === null) return
  throw isTaker
    ? conflict(
        "BUYER_PAUSED",
        "You cancelled or let time run out on 3 orders in 24 hours. You can buy again later."
      )
    : conflict("OFFER_UNAVAILABLE", OFFER_UNAVAILABLE)
}

/** The same answer for one that does not exist and one that this person cannot see. */
function notFound(): ApiError {
  return new ApiError(404, "ORDER_NOT_FOUND", "This order does not exist")
}

function assertTakeable(
  offer: Offer,
  { userId, isArbiter }: AuthSession,
  amount: DecimalAmount
): void {
  const problem = findTakeProblem(
    {
      authorId: offer.authorId,
      status: offer.status,
      minAmount: toDecimalAmount(offer.minAmount),
      maxAmount: toDecimalAmount(offer.maxAmount),
      availableAmount: toDecimalAmount(offer.availableAmount),
    },
    { userId, isArbiter, amount }
  )
  if (!problem) return

  const status = problem === "ARBITER_CANNOT_TRADE" ? 403 : 409
  throw new ApiError(status, problem, TAKE_PROBLEMS[problem])
}

/** Whether the wallet holds a trustline for the asset of the offer. */
async function canReceive(
  address: string,
  { assetCode: code, assetIssuer: issuer }: Offer,
  owner: string
): Promise<boolean> {
  if (!isStellarAccountAddress(issuer)) throw new Error("Invalid asset issuer")

  const wallet = await readWallet(address, { code, issuer }).catch(
    (cause: unknown) => {
      throw new ApiError(
        503,
        "STELLAR_UNAVAILABLE",
        `The wallet of the ${owner} could not be checked`,
        { cause }
      )
    }
  )
  return wallet.hasTrustline
}

/**
 * The buyer receives the asset at the end, and the platform wallet the fee: without a trustline
 * the escrow would be stuck (escrow-integration.md §2).
 */
async function assertCanReceive(
  buyerAddress: string,
  platformAddress: string | undefined,
  offer: Offer
): Promise<void> {
  const [buyerReady, platformReady] = await Promise.all([
    canReceive(buyerAddress, offer, "buyer"),
    platformAddress ? canReceive(platformAddress, offer, "platform") : true,
  ])
  if (!buyerReady) {
    throw conflict(
      "BUYER_TRUSTLINE_MISSING",
      "The wallet of the buyer cannot receive this asset"
    )
  }
  if (!platformReady) {
    throw conflict("OFFER_UNAVAILABLE", "This offer cannot take orders")
  }
}

/** The order that this key already created. Its content must be the same. */
async function findRepeated(
  { userId }: AuthSession,
  offerId: string,
  request: NewOrder
): Promise<{ id: string } | null> {
  const order = await db.order.findUnique({
    where: { idempotencyKey: request.idempotencyKey },
  })
  if (!order) return null

  const role = roleIn(order, userId)
  const isSame =
    role !== null &&
    order.offerId === offerId &&
    order.paymentMethodCode === request.paymentMethodCode &&
    order.assetAmount.equals(request.assetAmount) &&
    // Only a seller chooses the account here.
    (role === "buyer" ||
      (request.paymentAccountId !== null &&
        (await isPaidInAccount(order, request.paymentAccountId))))
  if (!isSame) {
    throw conflict(
      "IDEMPOTENCY_KEY_REUSED",
      "This request was already used for another order"
    )
  }
  return { id: order.id }
}

async function takeOffer(
  session: AuthSession,
  offerId: string,
  request: NewOrder,
  requestId: string
): Promise<{ id: string }> {
  const { userId, walletAddress } = session
  const { assetAmount, paymentMethodCode } = request
  const { platformFeePercent, arbiterAddress, platformAddresses } =
    serverEnv.escrow

  const found = await db.offer.findFirst({
    where: { id: offerId, OR: [{ status: "ACTIVE" }, { authorId: userId }] },
    include: {
      author: { select: { walletAddress: true } },
      paymentMethods: { where: { methodCode: paymentMethodCode } },
    },
  })
  if (!found) {
    throw new ApiError(404, "OFFER_NOT_FOUND", "This offer does not exist")
  }
  const { author, paymentMethods, ...offer } = found
  assertTakeable(offer, session, assetAmount)

  const [method] = paymentMethods
  if (!method) {
    throw conflict(
      "PAYMENT_METHOD_UNAVAILABLE",
      "This offer does not have this payment method"
    )
  }
  if (request.platformFeePercent !== platformFeePercent) {
    throw conflict("FEES_CHANGED", "The platform fee changed")
  }

  // Who delivers the asset is the seller, whoever published (OD-B10).
  const me = { id: userId, address: walletAddress }
  const other = { id: offer.authorId, address: author.walletAddress }
  const isSale = offer.direction === "SELL"
  const [buyer, seller] = isSale ? [me, other] : [other, me]
  const accountId = isSale ? method.paymentAccountId : request.paymentAccountId

  // Without the escrow settings, only the arbiter (escrow-integration.md §2).
  const platformWallets = platformAddresses
    ? Object.values(platformAddresses)
    : arbiterAddress
      ? [arbiterAddress]
      : []
  if (
    !areWalletsDistinct({
      buyerAddress: buyer.address,
      sellerAddress: seller.address,
      platformAddresses: platformWallets,
    })
  ) {
    throw conflict("OFFER_UNAVAILABLE", OFFER_UNAVAILABLE)
  }
  await assertCanReceive(buyer.address, platformAddresses?.platform, offer)

  const price = toDecimalAmount(offer.price)
  const fees = { protocolFeePercent: PROTOCOL_FEE_PERCENT, platformFeePercent }

  return db.$transaction(async (tx) => {
    // Before anything is taken (OD-B24).
    await assertBuyerNotPaused(tx, buyer.id, isSale)
    // The account first, and then the offer: the same order as publishing and archiving.
    const paymentDetailsCiphertext =
      accountId &&
      (await copyDetailsForOrder(tx, seller.id, accountId, {
        methodCode: paymentMethodCode,
        fiatCurrency: offer.fiatCurrency,
      }))
    if (!paymentDetailsCiphertext) {
      throw conflict(
        "PAYMENT_ACCOUNT_UNAVAILABLE",
        "The payment account of the seller cannot be used"
      )
    }

    if (!(await reserveLiquidity(tx, offerId, assetAmount))) {
      // Somebody was faster: the offer as it is now says why.
      assertTakeable(
        await tx.offer.findUniqueOrThrow({ where: { id: offerId } }),
        session,
        assetAmount
      )
      throw conflict("NOT_ENOUGH_LIQUIDITY", TAKE_PROBLEMS.NOT_ENOUGH_LIQUIDITY)
    }

    const { id } = await insertOrder(
      tx,
      {
        offerId,
        idempotencyKey: request.idempotencyKey,
        buyerId: buyer.id,
        sellerId: seller.id,
        buyerAddress: buyer.address,
        sellerAddress: seller.address,
        assetCode: offer.assetCode,
        assetIssuer: offer.assetIssuer,
        assetAmount,
        fiatCurrency: offer.fiatCurrency,
        fiatAmount: calculateFiatAmount(assetAmount, price),
        price,
        paymentMethodCode,
        paymentDetailsCiphertext,
        ...fees,
        estimatedNetAmount: calculateSettlement(assetAmount, fees).net,
        paymentWindowMinutes: offer.paymentWindowMinutes,
      },
      { role: isSale ? "buyer" : "seller", userId, requestId }
    )
    return { id }
  })
}

/** Accepts an offer. Moves no funds: the seller deposits later. */
export async function createOrder(
  session: AuthSession,
  offerId: string,
  request: NewOrder,
  requestId: string
): Promise<{ id: string }> {
  const repeated = await findRepeated(session, offerId, request)
  if (repeated) return repeated

  try {
    return await takeOffer(session, offerId, request, requestId)
  } catch (error) {
    // The same request, sent twice at once: the other one can have taken what was left.
    const twin = await findRepeated(session, offerId, request)
    if (twin) return twin
    throw error
  }
}

const TRADER = { select: { displayName: true, walletAddress: true } } as const

const parties = {
  buyer: TRADER,
  seller: TRADER,
} satisfies Prisma.OrderInclude

type OrderRecord = Prisma.OrderGetPayload<{ include: typeof parties }>

function toTrader({
  displayName,
  walletAddress,
}: OrderRecord["buyer"]): Trader {
  return { displayName, shortAddress: shortenAddress(walletAddress) }
}

function toConditions(order: Order): OrderConditions {
  return {
    id: order.id,
    state: order.state,
    assetCode: order.assetCode,
    assetAmount: toDecimalAmount(order.assetAmount),
    fiatCurrency: order.fiatCurrency,
    fiatAmount: toDecimalAmount(order.fiatAmount),
    price: toDecimalAmount(order.price),
    paymentMethodCode: order.paymentMethodCode,
    createdAt: order.createdAt.toISOString(),
    deadlineAt: deadlineOf(order)?.toISOString() ?? null,
  }
}

const DEADLINE_FIELDS = {
  CREATED: "depositDeadlineAt",
  IN_CUSTODY: "paymentDeadlineAt",
  PAYMENT_MARKED: "confirmationDeadlineAt",
} as const

/** `needsActionOf`, for the database. */
function waitingFor(userId: string, now: Date): Prisma.OrderWhereInput {
  return {
    settlementIntent: null,
    OR: NEXT_STEPS.map(({ state, role }) => ({
      state,
      [role === "buyer" ? "buyerId" : "sellerId"]: userId,
      [DEADLINE_FIELDS[state]]: { gt: now },
    })),
  }
}

/** The orders where the user is a party, newest first. */
export async function listOrders(
  userId: string,
  { state, role, needsAction, cursor }: OrderQuery
): Promise<OrderPage> {
  const now = new Date()
  const waiting = waitingFor(userId, now)
  const records = await db.order.findMany({
    where: {
      id: { lt: cursor },
      state,
      OR: [
        ...(role === "seller" ? [] : [{ buyerId: userId }]),
        ...(role === "buyer" ? [] : [{ sellerId: userId }]),
      ],
      ...(needsAction === true && { AND: waiting }),
      ...(needsAction === false && { NOT: waiting }),
    },
    orderBy: { id: "desc" },
    take: PAGE_SIZE + 1,
    include: parties,
  })
  const page = records.slice(0, PAGE_SIZE)

  return {
    orders: page.map((order) => {
      const isBuyer = order.buyerId === userId
      return {
        ...toConditions(order),
        role: isBuyer ? "buyer" : "seller",
        counterparty: toTrader(isBuyer ? order.seller : order.buyer),
        needsAction: needsActionOf(order, userId, now),
      }
    }),
    nextCursor: records.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    now: now.toISOString(),
  }
}

export async function findOrder(
  { userId, isArbiter }: AuthSession,
  id: string
): Promise<OrderDetail> {
  const order = await db.order.findUnique({
    where: { id },
    include: {
      ...parties,
      transitions: {
        orderBy: { sequence: "asc" },
        include: { escrowTransaction: { select: { txHash: true } } },
      },
    },
  })
  if (!order) throw notFound()

  const wasDisputed = order.transitions.some(
    ({ toState }) => toState === "IN_DISPUTE"
  )
  const role =
    roleIn(order, userId) ?? (isArbiter && wasDisputed ? "arbiter" : null)
  if (!role) throw notFound()

  const now = new Date()
  const conditions = toConditions(order)
  const fees = {
    protocolFeePercent: order.protocolFeePercent.toFixed(),
    platformFeePercent: order.platformFeePercent.toFixed(),
  }
  const { protocolFee, platformFee } = calculateSettlement(
    conditions.assetAmount,
    fees
  )
  const isHeld = order.holdAt !== null

  return {
    ...conditions,
    role,
    buyer: toTrader(order.buyer),
    seller: toTrader(order.seller),
    paymentWindowMinutes: order.paymentWindowMinutes,
    ...fees,
    protocolFee,
    platformFee,
    estimatedNetAmount: toDecimalAmount(order.estimatedNetAmount),
    isSettling: order.settlementIntent !== null && !isFinalState(order.state),
    isHeld,
    actions: isHeld ? [] : actionsOf(order, { role, userId }, now),
    history: order.transitions.map(({ escrowTransaction, ...entry }) => ({
      sequence: entry.sequence,
      toState: entry.toState,
      actorRole: entry.actorRole,
      reason: entry.reason,
      createdAt: entry.createdAt.toISOString(),
      txHash: escrowTransaction?.txHash ?? null,
    })),
    result: await readResult(order, conditions.assetAmount),
    inFlight: await readInFlight(order, role, userId),
    now: now.toISOString(),
  }
}

/** The state each signature moves the order from: once the order left it, nothing is on its way. */
const IN_FLIGHT_FROM = {
  MARK_PAID: "IN_CUSTODY",
  APPROVE_AND_RELEASE: "PAYMENT_MARKED",
} as const

/**
 * The caller's own notice or release that was sent and has not moved the order yet: `SUBMITTED`, or
 * `CONFIRMED` without its transition. Never another party's, never the arbiter's, never the XDR.
 */
async function readInFlight(
  order: Pick<Order, "id" | "state" | "buyerAddress" | "sellerAddress">,
  role: OrderDetail["role"],
  userId: string
): Promise<InFlight | null> {
  if (role === "arbiter") return null
  const action = role === "buyer" ? "MARK_PAID" : "APPROVE_AND_RELEASE"
  if (order.state !== IN_FLIGHT_FROM[action]) return null

  const transaction = await db.escrowTransaction.findFirst({
    where: {
      orderId: order.id,
      action,
      requestedById: userId,
      signerAddress:
        role === "buyer" ? order.buyerAddress : order.sellerAddress,
      OR: [
        { status: "SUBMITTED" },
        { status: "CONFIRMED", transitions: { none: {} } },
      ],
    },
    orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  })
  return transaction && { id: transaction.id, action }
}

/**
 * From the rows only, never from Trustless Work: what the chain was proven to pay, for a completed
 * order, or to return, for a cancelled one. The return is the transaction of the move to
 * `CANCELLED`: a later resolve on the closed order is not it.
 */
async function readResult(
  order: {
    readonly id: string
    readonly state: OrderState
    readonly transitions: readonly {
      readonly toState: OrderState
      readonly escrowTransaction: { readonly txHash: string } | null
    }[]
  },
  assetAmount: DecimalAmount
): Promise<TradeResult | null> {
  if (order.state !== "COMPLETED" && order.state !== "CANCELLED") return null
  const { rows, confirmed } = await readRows(order.id)
  if (order.state === "COMPLETED") {
    return tradeResultOf(assetAmount, rows, confirmed)
  }
  const cancel = order.transitions.find(
    ({ toState }) => toState === "CANCELLED"
  )
  return cancelResultOf(
    cancel?.escrowTransaction?.txHash ?? null,
    rows,
    confirmed
  )
}

async function readRows(orderId: string): Promise<{
  rows: {
    kind: MovementKind
    amount: DecimalAmount
    txHash: string
  }[]
  confirmed: ResultTransaction[]
}> {
  const [rows, confirmed] = await Promise.all([
    db.moneyMovement.findMany({
      where: { orderId },
      orderBy: [{ ledgerSeq: "asc" }, { id: "asc" }],
      select: { kind: true, amount: true, txHash: true },
    }),
    db.escrowTransaction.findMany({
      where: { orderId, status: "CONFIRMED" },
      orderBy: [{ confirmedAt: "asc" }, { id: "asc" }],
      select: { action: true, txHash: true },
    }),
  ])
  return {
    rows: rows.map(({ kind, amount, txHash }) => ({
      kind,
      amount: toDecimalAmount(amount),
      txHash,
    })),
    confirmed,
  }
}

/** The id of the URL, or the same 404 when it cannot be one. */
export function toOrderId(value: string | undefined): string {
  if (!isEntityId(value)) throw notFound()
  return value
}

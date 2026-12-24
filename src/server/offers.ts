import "server-only"

import {
  type OfferConditions,
  type OfferDirection,
  type OfferSituation,
  situationOf,
} from "@/domain/offer"
import { Prisma } from "@/generated/prisma/client"
import { shortenAddress } from "@/helpers/stellar.helper"
import { ApiError } from "@/lib/api/api-error"
import type { AuthSession } from "@/lib/auth/session"
import { db } from "@/lib/db"
import { serverEnv } from "@/lib/env/server"
import type { MarketFilters } from "@/lib/schemas/market-filters.schema"
import { type DecimalAmount, isDecimalAmount, isEntityId } from "@/types"

import { lockPaymentAccounts } from "./payment-accounts"

const PAGE_SIZE = 20

/** What any signed-in person may see: the payment methods, never the accounts (OD-B09). */
export interface OfferSummary {
  readonly id: string
  readonly direction: OfferDirection
  readonly situation: OfferSituation
  readonly assetCode: string
  readonly fiatCurrency: string
  readonly price: DecimalAmount
  readonly minAmount: DecimalAmount
  readonly maxAmount: DecimalAmount
  readonly totalAmount: DecimalAmount
  readonly availableAmount: DecimalAmount
  readonly paymentWindowMinutes: number
  readonly methodCodes: readonly string[]
  readonly createdAt: string
  readonly author: {
    readonly displayName: string | null
    readonly shortAddress: string
  }
  readonly isOwn: boolean
}

export interface OwnOfferSummary extends OfferSummary {
  readonly orderCount: number
}

interface Page<TOffer> {
  readonly offers: readonly TOffer[]
  readonly nextCursor: string | null
}

export interface MarketQuery extends MarketFilters {
  /** Of the offer: people who want to buy ask for `SELL`. */
  readonly direction: OfferDirection
  readonly cursor?: string
}

const summaryInclude = {
  author: { select: { displayName: true, walletAddress: true } },
  // Nothing else of the relation: it leads to the account.
  paymentMethods: {
    select: { methodCode: true },
    orderBy: { methodCode: "asc" },
  },
} satisfies Prisma.OfferInclude

type OfferRecord = Prisma.OfferGetPayload<{ include: typeof summaryInclude }>

/** The same answer for one that does not exist and one that this person cannot see. */
function notFound(): ApiError {
  return new ApiError(404, "OFFER_NOT_FOUND", "This offer does not exist")
}

function toAmount(value: Prisma.Decimal): DecimalAmount {
  const amount = value.toFixed()
  if (!isDecimalAmount(amount)) throw new Error("A stored amount is not valid")
  return amount
}

function toSummary(offer: OfferRecord, userId: string): OfferSummary {
  const amounts = {
    minAmount: toAmount(offer.minAmount),
    maxAmount: toAmount(offer.maxAmount),
    totalAmount: toAmount(offer.totalAmount),
    availableAmount: toAmount(offer.availableAmount),
  }

  return {
    id: offer.id,
    direction: offer.direction,
    situation: situationOf({ status: offer.status, ...amounts }),
    assetCode: offer.assetCode,
    fiatCurrency: offer.fiatCurrency,
    price: toAmount(offer.price),
    ...amounts,
    paymentWindowMinutes: offer.paymentWindowMinutes,
    methodCodes: offer.paymentMethods.map(({ methodCode }) => methodCode),
    createdAt: offer.createdAt.toISOString(),
    author: {
      displayName: offer.author.displayName,
      shortAddress: shortenAddress(offer.author.walletAddress),
    },
    isOwn: offer.authorId === userId,
  }
}

/** Newest first: ids are UUID v7, ordered by time. One more than the page says if there is another. */
function pageArguments(cursor: string | undefined) {
  return {
    where: { id: { lt: cursor } },
    orderBy: { id: "desc" },
    take: PAGE_SIZE + 1,
  } satisfies Prisma.OfferFindManyArgs
}

function toPage<TRecord extends { id: string }, TOffer>(
  records: readonly TRecord[],
  toOffer: (record: TRecord) => TOffer
): Page<TOffer> {
  const page = records.slice(0, PAGE_SIZE)
  const hasMore = records.length > PAGE_SIZE

  return {
    offers: page.map(toOffer),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  }
}

/** Moves no funds: the seller deposits in each order (§4). */
export async function publishOffer(
  { userId, isArbiter }: AuthSession,
  { paymentMethods, ...conditions }: OfferConditions
): Promise<OfferSummary> {
  if (isArbiter) {
    throw new ApiError(
      403,
      "ARBITER_CANNOT_TRADE",
      "The arbiter cannot publish offers"
    )
  }
  const { code: assetCode, issuer: assetIssuer } = serverEnv.escrow.asset
  const accountIds = paymentMethods.flatMap(({ paymentAccountId }) =>
    paymentAccountId === null ? [] : [paymentAccountId]
  )

  const offer = await db.$transaction(async (tx) => {
    const accounts = await lockPaymentAccounts(tx, userId, accountIds)
    const isUsable = paymentMethods.every(
      ({ methodCode, paymentAccountId }) =>
        paymentAccountId === null ||
        accounts.some(
          (account) =>
            account.id === paymentAccountId &&
            account.methodCode === methodCode &&
            account.fiatCurrency === conditions.fiatCurrency
        )
    )
    if (!isUsable) {
      throw new ApiError(
        409,
        "PAYMENT_ACCOUNT_UNAVAILABLE",
        "A payment account of this offer cannot be used"
      )
    }

    return tx.offer.create({
      data: {
        ...conditions,
        assetCode,
        assetIssuer,
        authorId: userId,
        availableAmount: conditions.totalAmount,
        paymentMethods: { create: [...paymentMethods] },
      },
      include: summaryInclude,
    })
  })
  return toSummary(offer, userId)
}

/** Only offers that can take an order. */
export async function listMarketOffers(
  userId: string,
  { direction, currency, method, amount, cursor }: MarketQuery
): Promise<Page<OfferSummary>> {
  const { where, ...page } = pageArguments(cursor)
  const offers = await db.offer.findMany({
    ...page,
    where: {
      ...where,
      direction,
      status: "ACTIVE",
      fiatCurrency: currency,
      paymentMethods: method ? { some: { methodCode: method } } : undefined,
      minAmount: { lte: amount },
      maxAmount: { gte: amount },
      AND: [
        { availableAmount: { gte: db.offer.fields.minAmount } },
        { availableAmount: { gte: amount } },
      ],
    },
    include: summaryInclude,
  })
  return toPage(offers, (offer) => toSummary(offer, userId))
}

export async function listOwnOffers(
  userId: string,
  cursor?: string
): Promise<Page<OwnOfferSummary>> {
  const { where, ...page } = pageArguments(cursor)
  const offers = await db.offer.findMany({
    ...page,
    where: { ...where, authorId: userId },
    include: { ...summaryInclude, _count: { select: { orders: true } } },
  })
  return toPage(offers, (offer) => ({
    ...toSummary(offer, userId),
    orderCount: offer._count.orders,
  }))
}

/** A withdrawn offer is only for its author. */
export async function findOffer(
  userId: string,
  id: string
): Promise<OfferSummary> {
  const offer = await db.offer.findFirst({
    where: { id, OR: [{ status: "ACTIVE" }, { authorId: userId }] },
    include: summaryInclude,
  })
  if (!offer) throw notFound()
  return toSummary(offer, userId)
}

/** Final. Orders that exist continue. */
export async function withdrawOffer(userId: string, id: string): Promise<void> {
  const own = { id, authorId: userId }
  const { count } = await db.offer.updateMany({
    where: { ...own, status: "ACTIVE" },
    data: { status: "WITHDRAWN", withdrawnAt: new Date() },
  })
  if (count > 0) return

  if ((await db.offer.count({ where: own })) === 0) throw notFound()
  throw new ApiError(
    409,
    "OFFER_ALREADY_WITHDRAWN",
    "This offer was already withdrawn"
  )
}

/**
 * Takes the amount of a new order from the offer, in the transaction that creates the order (F-03).
 * One statement checks and subtracts, so simultaneous orders never take more than there is. False when
 * the offer cannot give it: `findTakeProblem` says why.
 */
export async function reserveLiquidity(
  tx: Prisma.TransactionClient,
  offerId: string,
  amount: DecimalAmount
): Promise<boolean> {
  const { count } = await tx.offer.updateMany({
    where: {
      id: offerId,
      status: "ACTIVE",
      minAmount: { lte: amount },
      maxAmount: { gte: amount },
      availableAmount: { gte: amount },
    },
    data: { availableAmount: { decrement: amount } },
  })
  return count === 1
}

/** The id of the URL, or the same 404 when it cannot be one. */
export function toOfferId(value: string | undefined): string {
  if (!isEntityId(value)) throw notFound()
  return value
}

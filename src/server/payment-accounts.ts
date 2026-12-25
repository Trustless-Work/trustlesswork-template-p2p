import "server-only"

import {
  findPaymentMethod,
  maskPaymentDetails,
  type PaymentDetails,
  type PaymentMethod,
} from "@/domain/payment-method"
import type { Order, PaymentAccount, Prisma } from "@/generated/prisma/client"
import { ApiError } from "@/lib/api/api-error"
import { db } from "@/lib/db"
import { decrypt, encrypt } from "@/lib/encryption"
import type {
  NewPaymentAccount,
  PaymentAccountChanges,
} from "@/lib/schemas/payment-account.schema"
import { isEntityId } from "@/types"

/** Without the full details: they are only in `OwnPaymentAccount`. */
export interface PaymentAccountSummary {
  readonly id: string
  readonly methodCode: string
  readonly fiatCurrency: string
  readonly label: string
  readonly maskedValue: string
}

interface OwnPaymentAccount {
  readonly method: PaymentMethod
  readonly summary: PaymentAccountSummary
  readonly details: PaymentDetails
}

function contextOf(userId: string) {
  return {
    table: "PaymentAccount",
    field: "detailsCiphertext",
    ownerId: userId,
  }
}

/** The same answer for one that does not exist, is archived or belongs to somebody else. */
function notFound(): ApiError {
  return new ApiError(
    404,
    "PAYMENT_ACCOUNT_NOT_FOUND",
    "This payment account does not exist"
  )
}

function open(account: PaymentAccount): OwnPaymentAccount {
  const { id, userId, methodCode, fiatCurrency, label } = account
  const method = findPaymentMethod(methodCode)
  if (!method) throw new Error("A stored payment method left the catalog")

  const details = JSON.parse(
    decrypt(account.detailsCiphertext, contextOf(userId))
  ) as PaymentDetails
  const maskedValue = maskPaymentDetails(method, details)

  return {
    method,
    details,
    summary: { id, methodCode, fiatCurrency, label, maskedValue },
  }
}

export async function listPaymentAccounts(
  userId: string
): Promise<PaymentAccountSummary[]> {
  const accounts = await db.paymentAccount.findMany({
    where: { userId, archivedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })
  return accounts.map((account) => open(account).summary)
}

export async function findPaymentAccount(
  userId: string,
  id: string
): Promise<OwnPaymentAccount> {
  const account = await db.paymentAccount.findFirst({
    where: { id, userId, archivedAt: null },
  })
  if (!account) throw notFound()
  return open(account)
}

export async function createPaymentAccount(
  userId: string,
  { details, ...account }: NewPaymentAccount
): Promise<PaymentAccountSummary> {
  const created = await db.paymentAccount.create({
    data: {
      ...account,
      userId,
      detailsCiphertext: encrypt(JSON.stringify(details), contextOf(userId)),
    },
  })
  return open(created).summary
}

/** Orders keep their own copy of the details (BR-07), so they do not change. */
export async function updatePaymentAccount(
  userId: string,
  id: string,
  { label, details }: PaymentAccountChanges
): Promise<PaymentAccountSummary> {
  const { count } = await db.paymentAccount.updateMany({
    where: { id, userId, archivedAt: null },
    data: {
      label,
      detailsCiphertext: encrypt(JSON.stringify(details), contextOf(userId)),
    },
  })
  if (count === 0) throw notFound()
  return (await findPaymentAccount(userId, id)).summary
}

/**
 * The active accounts of the user among `ids`, locked until the transaction ends. Publishing an offer
 * and archiving both call it first: what they check afterwards sees what the other one did
 * (data-model.md §4).
 */
export function lockPaymentAccounts(
  tx: Prisma.TransactionClient,
  userId: string,
  ids: readonly string[]
) {
  return tx.$queryRaw<
    Pick<PaymentAccount, "id" | "methodCode" | "fiatCurrency">[]
  >`
    SELECT "id", "methodCode", "fiatCurrency" FROM "PaymentAccount"
    WHERE "id" = ANY(${ids}::uuid[]) AND "userId" = ${userId}::uuid AND "archivedAt" IS NULL
    ORDER BY "id" FOR UPDATE`
}

function orderContextOf(sellerId: string) {
  return {
    table: "Order",
    field: "paymentDetailsCiphertext",
    ownerId: sellerId,
  }
}

/** Whether an order pays its seller in this account, as it is now. */
export async function isPaidInAccount(
  { sellerId, paymentDetailsCiphertext }: Order,
  accountId: string
): Promise<boolean> {
  const account = await db.paymentAccount.findFirst({
    where: { id: accountId, userId: sellerId },
  })
  return (
    account !== null &&
    JSON.stringify(open(account).details) ===
      decrypt(paymentDetailsCiphertext, orderContextOf(sellerId))
  )
}

/**
 * The details frozen into the order (BR-07). A failure throws a fresh error with no cause: a parse
 * error message can quote the decrypted text.
 */
export function openOrderDetails({
  sellerId,
  paymentDetailsCiphertext,
}: Pick<Order, "sellerId" | "paymentDetailsCiphertext">): PaymentDetails {
  try {
    return JSON.parse(
      decrypt(paymentDetailsCiphertext, orderContextOf(sellerId))
    ) as PaymentDetails
  } catch {
    throw new Error("The payment details of an order could not be read")
  }
}

/**
 * The details of an account, encrypted again for the order that keeps them (BR-07). Locks the account
 * first. Null when the seller cannot be paid there.
 */
export async function copyDetailsForOrder(
  tx: Prisma.TransactionClient,
  sellerId: string,
  accountId: string,
  expected: Pick<PaymentAccount, "methodCode" | "fiatCurrency">
): Promise<string | null> {
  const [locked] = await lockPaymentAccounts(tx, sellerId, [accountId])
  if (
    locked?.methodCode !== expected.methodCode ||
    locked.fiatCurrency !== expected.fiatCurrency
  ) {
    return null
  }

  const account = await tx.paymentAccount.findUniqueOrThrow({
    where: { id: accountId },
  })
  return encrypt(
    JSON.stringify(open(account).details),
    orderContextOf(sellerId)
  )
}

export function archivePaymentAccount(
  userId: string,
  id: string
): Promise<void> {
  return db.$transaction(async (tx) => {
    const [account] = await lockPaymentAccounts(tx, userId, [id])
    if (!account) throw notFound()

    // Not in the statement that waits for the lock: it would not see an offer published meanwhile.
    const { count } = await tx.paymentAccount.updateMany({
      where: {
        id,
        offerPaymentMethods: { none: { offer: { status: "ACTIVE" } } },
      },
      data: { archivedAt: new Date() },
    })
    if (count === 0) {
      throw new ApiError(
        409,
        "PAYMENT_ACCOUNT_IN_USE",
        "An active offer uses this account. Withdraw the offer first"
      )
    }
  })
}

/** The id of the URL, or the same 404 when it cannot be one. */
export function toPaymentAccountId(value: string | undefined): string {
  if (!isEntityId(value)) throw notFound()
  return value
}

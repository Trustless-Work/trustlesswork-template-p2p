import "server-only"

import {
  findPaymentMethod,
  maskPaymentDetails,
  type PaymentDetails,
  type PaymentMethod,
} from "@/domain/payment-method"
import type { PaymentAccount } from "@/generated/prisma/client"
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

/** One statement decides. Publishing an offer must lock the account first (data-model.md §4). */
export async function archivePaymentAccount(
  userId: string,
  id: string
): Promise<void> {
  const own = { id, userId, archivedAt: null }
  const { count } = await db.paymentAccount.updateMany({
    where: {
      ...own,
      offerPaymentMethods: { none: { offer: { status: "ACTIVE" } } },
    },
    data: { archivedAt: new Date() },
  })
  if (count > 0) return

  if ((await db.paymentAccount.count({ where: own })) === 0) throw notFound()
  throw new ApiError(
    409,
    "PAYMENT_ACCOUNT_IN_USE",
    "An active offer uses this account. Withdraw the offer first"
  )
}

/** The id of the URL, or the same 404 when it cannot be one. */
export function toPaymentAccountId(value: string | undefined): string {
  if (!isEntityId(value)) throw notFound()
  return value
}

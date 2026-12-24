import { randomBytes, randomUUID } from "node:crypto"

import type { Offer, Order, User } from "@/generated/prisma/client"
import type {
  DisputeUncheckedCreateInput,
  EscrowTransactionUncheckedCreateInput,
  EvidenceUncheckedCreateInput,
  MoneyMovementUncheckedCreateInput,
  OfferUncheckedCreateInput,
  OrderTransitionUncheckedCreateInput,
  OrderUncheckedCreateInput,
} from "@/generated/prisma/models"
import { db } from "@/lib/db"

const ASSET = { assetCode: "USDC", assetIssuer: `G${"I".repeat(55)}` }
const LATER = new Date("2030-01-01T00:00:00.000Z")

function uniqueAddress(prefix: "G" | "C"): string {
  return prefix + randomBytes(28).toString("hex").slice(0, 55).toUpperCase()
}

function uniqueHash(): string {
  return randomBytes(32).toString("hex")
}

export function createUser(): Promise<User> {
  return db.user.create({ data: { walletAddress: uniqueAddress("G") } })
}

export async function createOffer(
  overrides: Partial<OfferUncheckedCreateInput> = {}
): Promise<Offer> {
  const authorId = overrides.authorId ?? (await createUser()).id

  return db.offer.create({
    data: {
      ...ASSET,
      direction: "SELL",
      fiatCurrency: "EUR",
      price: "0.92",
      minAmount: "10",
      maxAmount: "50",
      totalAmount: "100",
      availableAmount: "100",
      paymentWindowMinutes: 30,
      ...overrides,
      authorId,
    },
  })
}

export async function createOrder(
  overrides: Partial<OrderUncheckedCreateInput> = {}
): Promise<Order> {
  const [buyer, seller] = [await createUser(), await createUser()]
  const offer = await createOffer({ authorId: seller.id })

  return db.order.create({
    data: {
      ...ASSET,
      offerId: offer.id,
      idempotencyKey: randomUUID(),
      buyerId: buyer.id,
      sellerId: seller.id,
      buyerAddress: buyer.walletAddress,
      sellerAddress: seller.walletAddress,
      assetAmount: "50",
      fiatCurrency: "EUR",
      fiatAmount: "46",
      price: "0.92",
      paymentMethodCode: "SEPA",
      paymentDetailsCiphertext: "v1.a.b.c",
      protocolFeePercent: "0.3",
      platformFeePercent: "1",
      estimatedNetAmount: "49.35",
      paymentWindowMinutes: 30,
      depositDeadlineAt: LATER,
      ...overrides,
    },
  })
}

export function createTransition(
  order: Order,
  overrides: Partial<OrderTransitionUncheckedCreateInput> = {}
) {
  return db.orderTransition.create({
    data: {
      orderId: order.id,
      sequence: 0,
      toState: "CREATED",
      actorRole: "BUYER",
      actorId: order.buyerId,
      reason: "OFFER_ACCEPTED",
      requestId: "test",
      ...overrides,
    },
  })
}

export function createEscrowTransaction(
  order: Order,
  overrides: Partial<EscrowTransactionUncheckedCreateInput> = {}
) {
  return db.escrowTransaction.create({
    data: {
      orderId: order.id,
      action: "FUND",
      signerRole: "SELLER",
      signerAddress: order.sellerAddress,
      txHash: uniqueHash(),
      requestId: "test",
      expiresAt: LATER,
      ...overrides,
    },
  })
}

export async function createMovement(
  order: Order,
  overrides: Partial<MoneyMovementUncheckedCreateInput> = {}
) {
  const contractId = uniqueAddress("C")
  const escrow = await db.escrow.create({
    data: {
      orderId: order.id,
      contractId,
      network: "testnet",
      deployTxHash: uniqueHash(),
    },
  })

  return db.moneyMovement.create({
    data: {
      ...ASSET,
      orderId: order.id,
      escrowId: escrow.id,
      kind: "DEPOSIT",
      amount: "50",
      fromAddress: order.sellerAddress,
      toAddress: contractId,
      txHash: uniqueHash(),
      ledgerSeq: BigInt(1),
      occurredAt: new Date(),
      ...overrides,
    },
  })
}

export function createDispute(
  order: Order,
  overrides: Partial<DisputeUncheckedCreateInput> = {}
) {
  return db.dispute.create({
    data: {
      orderId: order.id,
      reason: "PARTY_DISPUTE",
      openedByRole: "BUYER",
      openedById: order.buyerId,
      ...overrides,
    },
  })
}

export function createEvidence(
  order: Order,
  overrides: Partial<EvidenceUncheckedCreateInput> = {}
) {
  return db.evidence.create({
    data: {
      orderId: order.id,
      submittedById: order.buyerId,
      context: "PAYMENT_RECEIPT",
      kind: "FILE",
      storageKey: uniqueHash(),
      fileName: "receipt.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: uniqueHash(),
      ...overrides,
    },
  })
}

export function createAuditEntry() {
  return db.auditLog.create({
    data: {
      requestId: "test",
      action: "order.create",
      entityType: "Order",
      outcome: "SUCCESS",
    },
  })
}

import { randomBytes } from "node:crypto"

import {
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk"

import type { Escrow, Order } from "@/generated/prisma/client"
import type { EscrowAction } from "@/generated/prisma/enums"
import { db } from "@/lib/db"
import { createEscrowTransaction, createOrder } from "@/lib/db/testing/records"
import type { DecimalAmount } from "@/types"

import { expectedEscrowConfig } from "../escrow-config"
import { confirmEscrowTransaction } from "../escrow-transactions"
import { chain, landOutside, partyXdr } from "./settlement-chain"

/**
 * Orders of two real Stellar accounts on the fake network (`settlement-chain.ts`), brought to a state
 * by their own steps (a fund, a notice) confirmed by hash, for the time limits' db tests (#78).
 */
export const AMOUNT = "1.2440206"
const MINUTE = 60_000

export interface Market {
  order: Order
  readonly escrow: Escrow | null
  readonly contractId: string
  readonly seller: Keypair
  readonly buyer: Keypair
}

const OPTIONS = { requestId: "limits-market" }

/** A `CREATED` order; with an escrow, deployed on the fake chain with its config and no balance. */
export async function openOrder({
  withEscrow = true,
  depositDeadlineAt,
  platform,
}: {
  readonly withEscrow?: boolean
  readonly depositDeadlineAt: Date
  readonly platform: string
}): Promise<Market> {
  const seller = Keypair.random()
  const buyer = Keypair.random()
  const order = await createOrder({
    sellerAddress: seller.publicKey(),
    buyerAddress: buyer.publicKey(),
    state: "CREATED",
    assetAmount: AMOUNT,
    assetIssuer: Keypair.random().publicKey(),
    depositDeadlineAt,
  })
  await db.offer.update({
    where: { id: order.offerId },
    data: { availableAmount: { decrement: order.assetAmount } },
  })
  const contractId = StrKey.encodeContract(randomBytes(32))
  let escrow: Escrow | null = null
  if (withEscrow) {
    escrow = await db.escrow.create({
      data: {
        orderId: order.id,
        contractId,
        network: "testnet",
        deployTxHash: randomBytes(32).toString("hex"),
      },
    })
    const config = expectedEscrowConfig(order)
    if (!config) throw new Error("No platform addresses")
    chain.escrows.set(contractId, {
      balance: "0.0000000" as DecimalAmount,
      isDisputed: false,
      resolved: false,
      released: false,
      seller: seller.publicKey(),
      platform,
      asset: { code: order.assetCode, issuer: order.assetIssuer },
      fees: {
        protocolFeePercent: order.protocolFeePercent.toFixed(),
        platformFeePercent: order.platformFeePercent.toFixed(),
      },
      config: { ...config, buyer: buyer.publicKey() },
    })
  }
  return { order, escrow, contractId, seller, buyer }
}

const FN = {
  FUND: "fund_escrow",
  MARK_PAID: "change_milestone_status",
  APPROVE_AND_RELEASE: "approve_and_release_milestones",
  DISPUTE: "dispute_escrow",
} as const

/**
 * A party's step as the app records it once sent: `SUBMITTED` at `sentAt` (the claim), its XDR as
 * Trustless Work builds it. Not on the network until `lands`.
 */
export async function sent(
  market: Market,
  action: keyof typeof FN & EscrowAction,
  signer: Keypair,
  sentAt: Date
) {
  const xdr = partyXdr(
    FN[action],
    signer.publicKey(),
    market.contractId,
    action === "FUND" ? AMOUNT : "0"
  )
  const txHash = TransactionBuilder.fromXDR(xdr, Networks.TESTNET)
    .hash()
    .toString("hex")
  const row = await createEscrowTransaction(market.order, {
    action,
    signerRole: signer === market.seller ? "SELLER" : "BUYER",
    signerAddress: signer.publicKey(),
    txHash,
    unsignedXdr: xdr,
    status: "SUBMITTED",
    builtAt: new Date(sentAt.getTime() - MINUTE),
    submittedAt: sentAt,
    expiresAt: new Date(sentAt.getTime() + 4 * MINUTE),
    escrowId: market.escrow?.id,
    contractId: market.contractId,
  })
  return { row, xdr, txHash }
}

/** The network takes a sent step in a ledger closed at `at` (no Trustless Work call counted). */
export function lands(xdr: string, at: Date): void {
  landOutside(xdr, at)
}

/** A party's wallet sends a step outside the app: landed at `at`, no row in the database. */
export function fromWallet(
  market: Market,
  action: keyof typeof FN,
  signer: Keypair,
  at: Date
): string {
  return landOutside(
    partyXdr(FN[action], signer.publicKey(), market.contractId),
    at
  )
}

/** Sends, lands and confirms a step of the app at `at`, then reads the order again. */
export async function step(
  market: Market,
  action: keyof typeof FN & EscrowAction,
  signer: Keypair,
  at: Date
): Promise<Market> {
  const { row, xdr } = await sent(market, action, signer, at)
  lands(xdr, at)
  const calls = chain.calls.length
  await confirmEscrowTransaction(row.id, OPTIONS)
  chain.calls.length = calls
  market.order = await db.order.findUniqueOrThrow({
    where: { id: market.order.id },
  })
  return market
}

/**
 * An order in `IN_CUSTODY` (funded by the seller at `at`) or `PAYMENT_MARKED` (and noticed by the
 * buyer a minute later), its current deadline then set to `deadline`.
 */
export async function orderIn(
  state: "IN_CUSTODY" | "PAYMENT_MARKED",
  { at, deadline, platform }: { at: Date; deadline: Date; platform: string }
): Promise<Market> {
  const market = await openOrder({
    depositDeadlineAt: new Date(at.getTime() + 10 * MINUTE),
    platform,
  })
  await step(market, "FUND", market.seller, at)
  if (market.order.state !== "IN_CUSTODY") {
    throw new Error(`The fund did not give custody: ${market.order.state}`)
  }
  if (state === "PAYMENT_MARKED") {
    const { order } = await step(
      market,
      "MARK_PAID",
      market.buyer,
      new Date(at.getTime() + MINUTE)
    )
    if (order.state !== "PAYMENT_MARKED") {
      throw new Error(`The notice did not move: ${order.state}`)
    }
  }
  market.order = await db.order.update({
    where: { id: market.order.id },
    data:
      state === "IN_CUSTODY"
        ? { paymentDeadlineAt: deadline }
        : { confirmationDeadlineAt: deadline },
  })
  return market
}

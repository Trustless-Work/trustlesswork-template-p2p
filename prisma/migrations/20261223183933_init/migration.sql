-- CreateEnum
CREATE TYPE "OfferDirection" AS ENUM ('SELL', 'BUY');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('ACTIVE', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "OrderState" AS ENUM ('CREATED', 'IN_CUSTODY', 'PAYMENT_MARKED', 'IN_DISPUTE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ActorRole" AS ENUM ('BUYER', 'SELLER', 'ARBITER', 'PLATFORM');

-- CreateEnum
CREATE TYPE "SettlementIntent" AS ENUM ('BUYER_CANCELLATION', 'SELLER_CANCELLATION', 'DEPOSIT_TIMEOUT', 'PAYMENT_TIMEOUT');

-- CreateEnum
CREATE TYPE "TransitionReason" AS ENUM ('OFFER_ACCEPTED', 'DEPOSIT_VERIFIED', 'PAYMENT_NOTICE', 'SELLER_CONFIRMATION', 'BUYER_CANCELLATION', 'SELLER_CANCELLATION', 'DEPOSIT_TIMEOUT', 'PAYMENT_TIMEOUT', 'CONFIRMATION_TIMEOUT', 'PARTY_DISPUTE', 'ARBITER_FOR_BUYER', 'ARBITER_FOR_SELLER');

-- CreateEnum
CREATE TYPE "EscrowAction" AS ENUM ('DEPLOY', 'FUND', 'MARK_PAID', 'APPROVE_AND_RELEASE', 'DISPUTE', 'RESOLVE_DISPUTE', 'WITHDRAW_EXCESS');

-- CreateEnum
CREATE TYPE "EscrowTxStatus" AS ENUM ('BUILT', 'SUBMITTED', 'CONFIRMED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- CreateEnum
CREATE TYPE "MoneyMovementKind" AS ENUM ('DEPOSIT', 'PAYOUT_TO_BUYER', 'RETURN_TO_SELLER', 'EXCESS_TO_SELLER', 'PROTOCOL_FEE', 'PLATFORM_FEE');

-- CreateEnum
CREATE TYPE "DisputeReason" AS ENUM ('PARTY_DISPUTE', 'CONFIRMATION_TIMEOUT');

-- CreateEnum
CREATE TYPE "DisputeDecision" AS ENUM ('BUYER', 'SELLER');

-- CreateEnum
CREATE TYPE "EvidenceContext" AS ENUM ('PAYMENT_RECEIPT', 'DISPUTE');

-- CreateEnum
CREATE TYPE "EvidenceKind" AS ENUM ('FILE', 'BANK_REFERENCE', 'NOTE');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('SUCCESS', 'REJECTED', 'ERROR');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "walletAddress" VARCHAR(56) NOT NULL,
    "displayName" VARCHAR(40),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthChallenge" (
    "id" UUID NOT NULL,
    "walletAddress" VARCHAR(56) NOT NULL,
    "message" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAccount" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "methodCode" VARCHAR(32) NOT NULL,
    "fiatCurrency" CHAR(3) NOT NULL,
    "label" VARCHAR(40) NOT NULL,
    "detailsCiphertext" TEXT NOT NULL,
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PaymentAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Offer" (
    "id" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "direction" "OfferDirection" NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'ACTIVE',
    "assetCode" VARCHAR(12) NOT NULL,
    "assetIssuer" VARCHAR(56) NOT NULL,
    "fiatCurrency" CHAR(3) NOT NULL,
    "price" DECIMAL(20,6) NOT NULL,
    "minAmount" DECIMAL(20,7) NOT NULL,
    "maxAmount" DECIMAL(20,7) NOT NULL,
    "totalAmount" DECIMAL(20,7) NOT NULL,
    "availableAmount" DECIMAL(20,7) NOT NULL,
    "paymentWindowMinutes" INTEGER NOT NULL,
    "withdrawnAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Offer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfferPaymentMethod" (
    "offerId" UUID NOT NULL,
    "methodCode" VARCHAR(32) NOT NULL,
    "paymentAccountId" UUID,

    CONSTRAINT "OfferPaymentMethod_pkey" PRIMARY KEY ("offerId","methodCode")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "buyerId" UUID NOT NULL,
    "sellerId" UUID NOT NULL,
    "buyerAddress" VARCHAR(56) NOT NULL,
    "sellerAddress" VARCHAR(56) NOT NULL,
    "assetCode" VARCHAR(12) NOT NULL,
    "assetIssuer" VARCHAR(56) NOT NULL,
    "assetAmount" DECIMAL(20,7) NOT NULL,
    "fiatCurrency" CHAR(3) NOT NULL,
    "fiatAmount" DECIMAL(20,2) NOT NULL,
    "price" DECIMAL(20,6) NOT NULL,
    "paymentMethodCode" VARCHAR(32) NOT NULL,
    "paymentDetailsCiphertext" TEXT NOT NULL,
    "protocolFeePercent" DECIMAL(5,2) NOT NULL,
    "platformFeePercent" DECIMAL(5,2) NOT NULL,
    "estimatedNetAmount" DECIMAL(20,7) NOT NULL,
    "paymentWindowMinutes" INTEGER NOT NULL,
    "state" "OrderState" NOT NULL DEFAULT 'CREATED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "settlementIntent" "SettlementIntent",
    "settlementIntentAt" TIMESTAMPTZ(3),
    "depositDeadlineAt" TIMESTAMPTZ(3) NOT NULL,
    "paymentDeadlineAt" TIMESTAMPTZ(3),
    "confirmationDeadlineAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderTransition" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "fromState" "OrderState",
    "toState" "OrderState" NOT NULL,
    "actorRole" "ActorRole" NOT NULL,
    "actorId" UUID,
    "reason" "TransitionReason" NOT NULL,
    "escrowTransactionId" UUID,
    "requestId" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderTransition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Escrow" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "contractId" VARCHAR(56) NOT NULL,
    "network" VARCHAR(16) NOT NULL,
    "type" VARCHAR(16) NOT NULL DEFAULT 'single-release',
    "contractVersion" VARCHAR(8) NOT NULL DEFAULT 'v2',
    "deployTxHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Escrow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EscrowTransaction" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "escrowId" UUID,
    "contractId" VARCHAR(56),
    "action" "EscrowAction" NOT NULL,
    "status" "EscrowTxStatus" NOT NULL DEFAULT 'BUILT',
    "signerRole" "ActorRole" NOT NULL,
    "signerAddress" VARCHAR(56) NOT NULL,
    "requestedById" UUID,
    "txHash" CHAR(64) NOT NULL,
    "unsignedXdr" TEXT,
    "ledgerSeq" BIGINT,
    "errorCode" VARCHAR(80),
    "twTraceId" VARCHAR(80),
    "requestId" VARCHAR(64) NOT NULL,
    "builtAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "submittedAt" TIMESTAMPTZ(3),
    "confirmedAt" TIMESTAMPTZ(3),
    "failedAt" TIMESTAMPTZ(3),

    CONSTRAINT "EscrowTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "id" VARCHAR(80) NOT NULL,
    "type" VARCHAR(64) NOT NULL,
    "network" VARCHAR(16) NOT NULL,
    "contractId" VARCHAR(56),
    "orderId" UUID,
    "txHash" CHAR(64),
    "ledgerSeq" BIGINT,
    "txIndex" INTEGER,
    "eventIndex" INTEGER,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "WebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processedAt" TIMESTAMPTZ(3),
    "lastError" VARCHAR(200),

    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MoneyMovement" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "escrowId" UUID NOT NULL,
    "kind" "MoneyMovementKind" NOT NULL,
    "amount" DECIMAL(20,7) NOT NULL,
    "assetCode" VARCHAR(12) NOT NULL,
    "assetIssuer" VARCHAR(56) NOT NULL,
    "fromAddress" VARCHAR(56) NOT NULL,
    "toAddress" VARCHAR(56) NOT NULL,
    "txHash" CHAR(64) NOT NULL,
    "ledgerSeq" BIGINT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MoneyMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CancellationDeclaration" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "buyerId" UUID NOT NULL,
    "textVersion" VARCHAR(16) NOT NULL,
    "declaredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CancellationDeclaration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Dispute" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "reason" "DisputeReason" NOT NULL,
    "openedByRole" "ActorRole" NOT NULL,
    "openedById" UUID,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "slaAlertedAt" TIMESTAMPTZ(3),
    "decision" "DisputeDecision",
    "decisionNote" VARCHAR(1000),
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Dispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evidence" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "disputeId" UUID,
    "submittedById" UUID NOT NULL,
    "context" "EvidenceContext" NOT NULL,
    "kind" "EvidenceKind" NOT NULL,
    "textCiphertext" TEXT,
    "storageKey" VARCHAR(200),
    "fileName" VARCHAR(120),
    "mimeType" VARCHAR(40),
    "sizeBytes" INTEGER,
    "sha256" CHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "requestId" VARCHAR(64) NOT NULL,
    "actorRole" "ActorRole",
    "actorId" UUID,
    "action" VARCHAR(64) NOT NULL,
    "entityType" VARCHAR(32) NOT NULL,
    "entityId" VARCHAR(80),
    "outcome" "AuditOutcome" NOT NULL,
    "errorCode" VARCHAR(80),
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_walletAddress_key" ON "User"("walletAddress");

-- CreateIndex
CREATE INDEX "AuthChallenge_walletAddress_createdAt_idx" ON "AuthChallenge"("walletAddress", "createdAt");

-- CreateIndex
CREATE INDEX "AuthChallenge_expiresAt_idx" ON "AuthChallenge"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX "PaymentAccount_userId_archivedAt_idx" ON "PaymentAccount"("userId", "archivedAt");

-- CreateIndex
CREATE INDEX "Offer_status_direction_fiatCurrency_createdAt_idx" ON "Offer"("status", "direction", "fiatCurrency", "createdAt");

-- CreateIndex
CREATE INDEX "Offer_authorId_createdAt_idx" ON "Offer"("authorId", "createdAt");

-- CreateIndex
CREATE INDEX "OfferPaymentMethod_paymentAccountId_idx" ON "OfferPaymentMethod"("paymentAccountId");

-- CreateIndex
CREATE INDEX "Order_buyerId_state_createdAt_idx" ON "Order"("buyerId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "Order_sellerId_state_createdAt_idx" ON "Order"("sellerId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "Order_offerId_idx" ON "Order"("offerId");

-- CreateIndex
CREATE INDEX "Order_state_depositDeadlineAt_idx" ON "Order"("state", "depositDeadlineAt");

-- CreateIndex
CREATE INDEX "Order_state_paymentDeadlineAt_idx" ON "Order"("state", "paymentDeadlineAt");

-- CreateIndex
CREATE INDEX "Order_state_confirmationDeadlineAt_idx" ON "Order"("state", "confirmationDeadlineAt");

-- CreateIndex
CREATE INDEX "OrderTransition_actorId_idx" ON "OrderTransition"("actorId");

-- CreateIndex
CREATE INDEX "OrderTransition_escrowTransactionId_idx" ON "OrderTransition"("escrowTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderTransition_orderId_sequence_key" ON "OrderTransition"("orderId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "Escrow_orderId_key" ON "Escrow"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "Escrow_contractId_key" ON "Escrow"("contractId");

-- CreateIndex
CREATE UNIQUE INDEX "Escrow_deployTxHash_key" ON "Escrow"("deployTxHash");

-- CreateIndex
CREATE UNIQUE INDEX "EscrowTransaction_txHash_key" ON "EscrowTransaction"("txHash");

-- CreateIndex
CREATE INDEX "EscrowTransaction_orderId_builtAt_idx" ON "EscrowTransaction"("orderId", "builtAt");

-- CreateIndex
CREATE INDEX "EscrowTransaction_status_submittedAt_idx" ON "EscrowTransaction"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "EscrowTransaction_escrowId_idx" ON "EscrowTransaction"("escrowId");

-- CreateIndex
CREATE INDEX "WebhookEvent_status_receivedAt_idx" ON "WebhookEvent"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "WebhookEvent_contractId_ledgerSeq_idx" ON "WebhookEvent"("contractId", "ledgerSeq");

-- CreateIndex
CREATE INDEX "WebhookEvent_orderId_idx" ON "WebhookEvent"("orderId");

-- CreateIndex
CREATE INDEX "MoneyMovement_orderId_occurredAt_idx" ON "MoneyMovement"("orderId", "occurredAt");

-- CreateIndex
CREATE INDEX "MoneyMovement_escrowId_idx" ON "MoneyMovement"("escrowId");

-- CreateIndex
CREATE UNIQUE INDEX "MoneyMovement_txHash_kind_key" ON "MoneyMovement"("txHash", "kind");

-- CreateIndex
CREATE INDEX "ChatMessage_orderId_createdAt_idx" ON "ChatMessage"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatMessage_authorId_idx" ON "ChatMessage"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "CancellationDeclaration_orderId_key" ON "CancellationDeclaration"("orderId");

-- CreateIndex
CREATE INDEX "CancellationDeclaration_buyerId_idx" ON "CancellationDeclaration"("buyerId");

-- CreateIndex
CREATE UNIQUE INDEX "Dispute_orderId_key" ON "Dispute"("orderId");

-- CreateIndex
CREATE INDEX "Dispute_decidedAt_openedAt_idx" ON "Dispute"("decidedAt", "openedAt");

-- CreateIndex
CREATE INDEX "Dispute_openedById_idx" ON "Dispute"("openedById");

-- CreateIndex
CREATE INDEX "Dispute_decidedById_idx" ON "Dispute"("decidedById");

-- CreateIndex
CREATE UNIQUE INDEX "Evidence_storageKey_key" ON "Evidence"("storageKey");

-- CreateIndex
CREATE INDEX "Evidence_orderId_createdAt_idx" ON "Evidence"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "Evidence_disputeId_idx" ON "Evidence"("disputeId");

-- CreateIndex
CREATE INDEX "Evidence_submittedById_idx" ON "Evidence"("submittedById");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_createdAt_idx" ON "AuditLog"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_requestId_idx" ON "AuditLog"("requestId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAccount" ADD CONSTRAINT "PaymentAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfferPaymentMethod" ADD CONSTRAINT "OfferPaymentMethod_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfferPaymentMethod" ADD CONSTRAINT "OfferPaymentMethod_paymentAccountId_fkey" FOREIGN KEY ("paymentAccountId") REFERENCES "PaymentAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderTransition" ADD CONSTRAINT "OrderTransition_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderTransition" ADD CONSTRAINT "OrderTransition_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderTransition" ADD CONSTRAINT "OrderTransition_escrowTransactionId_fkey" FOREIGN KEY ("escrowTransactionId") REFERENCES "EscrowTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Escrow" ADD CONSTRAINT "Escrow_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscrowTransaction" ADD CONSTRAINT "EscrowTransaction_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscrowTransaction" ADD CONSTRAINT "EscrowTransaction_escrowId_fkey" FOREIGN KEY ("escrowId") REFERENCES "Escrow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EscrowTransaction" ADD CONSTRAINT "EscrowTransaction_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookEvent" ADD CONSTRAINT "WebhookEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoneyMovement" ADD CONSTRAINT "MoneyMovement_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MoneyMovement" ADD CONSTRAINT "MoneyMovement_escrowId_fkey" FOREIGN KEY ("escrowId") REFERENCES "Escrow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CancellationDeclaration" ADD CONSTRAINT "CancellationDeclaration_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CancellationDeclaration" ADD CONSTRAINT "CancellationDeclaration_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "Dispute"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guarantees Prisma cannot express: docs/engineering/data-model.md §6

-- Money and conditions
ALTER TABLE "Offer"
  ADD CONSTRAINT offer_amounts_valid CHECK ("price" > 0 AND "minAmount" > 0 AND "minAmount" <= "maxAmount" AND "maxAmount" <= "totalAmount"),
  ADD CONSTRAINT offer_liquidity_valid CHECK ("availableAmount" >= 0 AND "availableAmount" <= "totalAmount");
ALTER TABLE "Order"
  ADD CONSTRAINT order_amounts_valid CHECK ("assetAmount" > 0 AND "fiatAmount" > 0 AND "price" > 0 AND "estimatedNetAmount" > 0),
  ADD CONSTRAINT order_parties_differ CHECK ("buyerId" <> "sellerId" AND "buyerAddress" <> "sellerAddress");
ALTER TABLE "MoneyMovement"
  ADD CONSTRAINT movement_amount_positive CHECK ("amount" > 0);

-- Actor integrity (BR-16)
ALTER TABLE "OrderTransition"
  ADD CONSTRAINT transition_actor_valid CHECK (("actorRole" = 'PLATFORM') = ("actorId" IS NULL));

-- Evidence shape
ALTER TABLE "Evidence"
  ADD CONSTRAINT evidence_shape_valid CHECK (
    ("kind" = 'FILE' AND "storageKey" IS NOT NULL AND "sha256" IS NOT NULL AND "mimeType" IS NOT NULL AND "sizeBytes" IS NOT NULL AND "sizeBytes" > 0 AND "textCiphertext" IS NULL)
    OR ("kind" <> 'FILE' AND "textCiphertext" IS NOT NULL AND "storageKey" IS NULL)),
  ADD CONSTRAINT evidence_context_valid CHECK (("context" = 'DISPUTE') = ("disputeId" IS NOT NULL));

-- One in-flight escrow transaction per order
CREATE UNIQUE INDEX escrow_tx_one_in_flight ON "EscrowTransaction" ("orderId") WHERE "status" = 'SUBMITTED';

-- Append-only tables
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER order_transition_append_only BEFORE UPDATE OR DELETE ON "OrderTransition" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER money_movement_append_only BEFORE UPDATE OR DELETE ON "MoneyMovement" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER evidence_append_only BEFORE UPDATE OR DELETE ON "Evidence" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Row triggers do not run on TRUNCATE
CREATE TRIGGER order_transition_no_truncate BEFORE TRUNCATE ON "OrderTransition" FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER money_movement_no_truncate BEFORE TRUNCATE ON "MoneyMovement" FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER evidence_no_truncate BEFORE TRUNCATE ON "Evidence" FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "AuditLog" FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- Frozen order conditions (BR-07)
CREATE FUNCTION forbid_condition_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."offerId", NEW."buyerId", NEW."sellerId", NEW."buyerAddress", NEW."sellerAddress", NEW."assetCode", NEW."assetIssuer",
      NEW."assetAmount", NEW."fiatCurrency", NEW."fiatAmount", NEW."price", NEW."paymentMethodCode", NEW."paymentDetailsCiphertext",
      NEW."protocolFeePercent", NEW."platformFeePercent", NEW."estimatedNetAmount", NEW."paymentWindowMinutes")
     IS DISTINCT FROM
     (OLD."offerId", OLD."buyerId", OLD."sellerId", OLD."buyerAddress", OLD."sellerAddress", OLD."assetCode", OLD."assetIssuer",
      OLD."assetAmount", OLD."fiatCurrency", OLD."fiatAmount", OLD."price", OLD."paymentMethodCode", OLD."paymentDetailsCiphertext",
      OLD."protocolFeePercent", OLD."platformFeePercent", OLD."estimatedNetAmount", OLD."paymentWindowMinutes")
  THEN RAISE EXCEPTION 'order conditions are frozen (BR-07)'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_conditions_frozen BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION forbid_condition_change();

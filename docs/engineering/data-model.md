# Data Model

PostgreSQL schema, managed with **Prisma ORM 7** (`OD-T02`). Meaning and permissions of each
entity live in [`domain-model.md`](../product/domain-model.md); this file fixes how they are stored.
Implemented in F-09: `prisma/schema.prisma` and `prisma/migrations/` **are the source**, and this
file is updated with them in the same change. `pnpm test:db` proves §6.

## 1. What is stored, and what is not

| Data | Stored? | Source of truth |
| --- | --- | --- |
| Order state, history, frozen conditions | Yes | This database |
| Escrow balance, milestones, roles, flags | **No** | Trustless Work / Stellar, fetched by `contractId` |
| Escrow reference (`contractId`, network, type, deploy hash) | Yes, `Escrow` | Trustless Work |
| Transactions the server built and their result | Yes, `EscrowTransaction` | Stellar (by `txHash`) |
| Confirmed movements of money | Yes, `MoneyMovement` | Stellar; this is our receipt |
| Webhook envelope | Yes, `WebhookEvent` | Trustless Work |
| Webhook `data.escrow` snapshot | **No** | Fetched again when processing |
| Files | Object storage; hash and key in `Evidence` | Object storage |
| XLM and USDC balances, trustlines | **No** | Stellar |

To show escrow details, the server fetches them from Trustless Work by `contractId` on each
request. Terminal decisions use the chain-authoritative endpoints (`OD-T11`).

## 2. Relationships

```mermaid
erDiagram
  User ||--o{ Session : has
  User ||--o{ PaymentAccount : owns
  User ||--o{ Offer : publishes
  Offer ||--|{ OfferPaymentMethod : accepts
  PaymentAccount |o--o{ OfferPaymentMethod : "used by"
  Offer ||--o{ Order : creates
  User ||--o{ Order : "buys / sells"
  Order ||--|{ OrderTransition : "history (BR-16)"
  Order ||--o| Escrow : "custody"
  Order ||--o{ EscrowTransaction : "on-chain steps"
  Escrow ||--o{ MoneyMovement : ledger
  Order ||--o{ WebhookEvent : receives
  Order ||--o{ ChatMessage : chat
  Order ||--o{ Evidence : files
  Order ||--o| Dispute : dispute
  Dispute ||--o{ Evidence : supports
  Order ||--o| CancellationDeclaration : declares
```

`AuthChallenge` and `AuditLog` stand alone.

## 3. Traceability

Every question about an order must be answerable from the database plus a `txHash`:

| Question | Answered by |
| --- | --- |
| Who changed the state, when and why? | `OrderTransition` (BR-16) |
| Which transaction caused it? | `OrderTransition.escrowTransactionId` → `txHash` → Stellar explorer |
| Where did the money go? | `MoneyMovement`: one row per movement with from, to, amount, `txHash`, ledger |
| Did what came in equal what went out? | Σ `DEPOSIT` = Σ every other kind, once settled |
| What failed? | `EscrowTransaction.errorCode` and `twTraceId`; `WebhookEvent.lastError` |
| Who tried something forbidden? | `AuditLog` with `outcome = REJECTED` |
| What did one request touch? | `requestId`, shared by `AuditLog`, `OrderTransition`, `EscrowTransaction` and server logs |
| When did the buyer first see where to pay? | `AuditLog` `payment_details.reveal` (F-05 #68): one row per order, the buyer's first view, written under the order lock; metadata only `orderId`. The seller's views are not recorded. Verified on testnet (F-05 T038): one row per order after 21 buyer reads, none for 19 seller reads |

**Where `MoneyMovement` rows come from (F-13 #57, `specs/010-webhooks/research.md` §3).** Only the order's asset
counts; any other token is never a row.

- **Payouts, returns, excess and fees**: Horizon effects of the confirmed transaction, written in the same DB transaction
  that confirms an `APPROVE_AND_RELEASE`, `RESOLVE_DISPUTE` or `WITHDRAW_EXCESS`. Only `account_credited` effects whose
  `asset_code` and `asset_issuer` are the order's, summed per recipient and checked to the stroop against
  `calculateSettlement` (`src/domain/money-movements.ts`). Effects not readable yet leave the transaction open. A mismatch
  still confirms the transaction (the network has spoken) and writes no row; it raises the `MONEY_MISMATCH` integrity
  alert once per transaction and reason, without a hold. `DEPLOY` and `FUND` never read effects, so a Horizon outage
  cannot stop a deposit.
- **Deposits**: the Trustless Work deposits trail, only entries whose `assetInfo.contractId` is the order's asset contract,
  from any sender, one row per escrow and `txHash` (entries summed). The verifying deposit's rows are written with the
  `DEPOSIT_VERIFIED` move, or on their own when a hold refuses that move (F-13 #59). That read stops once the seller is
  covered, so the last ledger read is left out when pages remain (a transaction can continue on the next page, and
  `skipDuplicates` would keep a partial sum for good); a later full read records it. While an order is `CREATED` only the
  deposit check reads the trail, so a deposit that never gave custody (a partial one sent outside the app) gets its row at
  the first reconciliation after the order left `CREATED`: for a cancelled order, its hourly closed visit. Until then
  its `RETURN_TO_SELLER` and fee rows have no `DEPOSIT` to balance them.
- **Payouts sent outside the app** (F-13 #59): an alerted release, resolve or withdraw gets its rows from the same Horizon
  effects, once, on its own (the transaction is not adopted). Effects not readable yet → read again by the next run.
- **Balance check** (F-13 #57, step 5 of reconciliation): a final order with its whole trail read and 0 of its asset left
  in the escrow has Σ `DEPOSIT` = Σ every other kind (`isBalanced`), else one `MONEY_MISMATCH` alert without a hold. The
  withdraw's fee rows (G-11, `OD-B17`) are what makes a returned excess balance.
- **Rows a stranger can cause never break a write.** `skipDuplicates` skips only unique-key conflicts, and any other
  constraint failure fails the whole DB transaction (custody or confirmation). So no row is built with an amount of 0 (a
  transfer of 0 is valid on Stellar), a sum beyond DECIMAL(20,7), an address that is no account or contract, or a close
  time that is no date. Such deposit entries are left out. In a payout, a credit of 0 is ignored and any other such credit
  is a mismatch (confirmed, no row).

**Log rules.** Server logs are structured JSON with `requestId`, `orderId`, `contractId` and
`txHash`. Never log secrets, cookies, signed or unsigned XDR, payment details, chat text or
evidence content. `AuditLog.metadata` follows the same rule. `src/lib/redact.ts` enforces it, and
errors are logged without their message, which can repeat the data of the call.

Route handlers get all this from `withRequest` (`src/lib/api/with-request.ts`).

## 4. Conventions

- Ids are UUID v7. An order id goes on-chain as `engagementId`, so it must reveal nothing.
- Token amounts are `Decimal(20,7)` (Stellar precision), fiat `Decimal(20,2)`. **Never use
  JavaScript floats for money**: calculate with `src/domain/money.ts`. Pass a Prisma `Decimal` to it
  with `.toFixed()`, because `.toString()` writes small amounts as `1e-7`. Fiat amounts round to
  2 decimals, half up (`RD-09`). Conversion to the numbers Trustless Work expects happens
  only in the escrow adapter.
- Times are `timestamptz` in UTC.
- `Order.state` and `OrderTransition` are written in one database transaction, updating
  `WHERE id = ? AND version = ?`. Zero rows updated means someone else moved the order first.
- Accepting an offer lowers `availableAmount` in the same transaction as the new order,
  `WHERE availableAmount >= amount`.
- `settlementIntent` marks an accepted cancellation or timeout whose on-chain steps are
  unfinished. It locks the order and lets the scheduler resume. **It is not a state** (§5
  of the business context stays closed). It stays on the order after `CANCELLED`, and `settlementIntentAt` is when the
  cancellation was accepted: the buyer pause of `OD-B24` counts from it, once the order is `CANCELLED` (a cancellation
  still returning funds does not count yet). It is cleared only when a party step that landed before it wins (F-06).
- Bank details, bank references and notes are encrypted (AES-256-GCM, `DATA_ENCRYPTION_KEY`) with
  `src/lib/encryption.ts`. Each value is bound to its table, field and owner: copying one to another
  row means decrypting it and encrypting it again.
- `ActorRole` is uppercase here and `Actor` lowercase in `src/domain/`: `actorRoleOf()` translates (`RD-08`).
- Nothing is deleted: relations use `onDelete: Restrict`. Users archive payment accounts and
  withdraw offers.
- An account of an active offer cannot be archived. Publishing an offer and archiving an account **both** lock the account
  first (`lockPaymentAccounts`, `SELECT … FOR UPDATE` where `archivedAt` is null) and check in a **later** statement. One lock
  is not enough: a statement that waits for a lock still uses its old snapshot of the other tables, so an archive in one
  statement would not see the offer published meanwhile.
- `reserveLiquidity` (`src/server/offers.ts`) is the only place that lowers `availableAmount`, and `createOrder` calls it in the
  transaction that creates the order. Only `moveOrder` raises it again, when an order is cancelled.
- Only `src/server/order-transitions.ts` writes `Order` and `OrderTransition` (enforced by ESLint).
- Evidence takes the order lock without writing the order: `submitEvidence` (`src/server/evidence.ts`) runs
  `SELECT "state" FROM "Order" … FOR UPDATE`, checks role, state, open dispute and file count again, and inserts the `Evidence`
  row and its `AuditLog` entry in the same transaction (`writeAuditLog(entry, tx)`; `audit.recordedInTransaction()` stops
  `withRequest` from writing a second one). The file is stored before the transaction, so no lock waits on storage. After a
  failed save, the row is looked up by `storageKey` under the same lock, so a commit still being applied ends first.
- `Order.idempotencyKey` is made by the browser for each acceptance: sending it again returns the same order.
- "Sold out" is not stored: an offer is sold out when `availableAmount` is below `minAmount` (`situationOf`).
- In `AuditLog`, `actorRole` is null when a user acts outside an order: there is no buyer or seller yet.
- One database per Stellar network.

## 5. Prisma schema

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

// ───────────── Enums ─────────────

enum OfferDirection {
  SELL
  BUY
}

enum OfferStatus {
  ACTIVE
  WITHDRAWN
}

/// Closed list: business-context.md §5. Never add a value.
enum OrderState {
  CREATED
  IN_CUSTODY
  PAYMENT_MARKED
  IN_DISPUTE
  COMPLETED
  CANCELLED
}

enum ActorRole {
  BUYER
  SELLER
  ARBITER
  PLATFORM
}

/// Accepted work that still has on-chain steps to finish. Not a state.
enum SettlementIntent {
  BUYER_CANCELLATION
  SELLER_CANCELLATION
  DEPOSIT_TIMEOUT
  PAYMENT_TIMEOUT
}

enum TransitionReason {
  OFFER_ACCEPTED
  DEPOSIT_VERIFIED
  PAYMENT_NOTICE
  SELLER_CONFIRMATION
  BUYER_CANCELLATION
  SELLER_CANCELLATION
  DEPOSIT_TIMEOUT
  PAYMENT_TIMEOUT
  CONFIRMATION_TIMEOUT
  PARTY_DISPUTE
  ARBITER_FOR_BUYER
  ARBITER_FOR_SELLER
}

enum EscrowAction {
  DEPLOY
  FUND
  MARK_PAID
  APPROVE_AND_RELEASE
  DISPUTE
  RESOLVE_DISPUTE
  WITHDRAW_EXCESS
}

enum EscrowTxStatus {
  BUILT
  SUBMITTED
  CONFIRMED
  FAILED
  EXPIRED
}

enum WebhookStatus {
  RECEIVED
  PROCESSED
  IGNORED
  FAILED
}

enum MoneyMovementKind {
  DEPOSIT
  PAYOUT_TO_BUYER
  RETURN_TO_SELLER
  EXCESS_TO_SELLER
  PROTOCOL_FEE
  PLATFORM_FEE
}

enum DisputeReason {
  PARTY_DISPUTE
  CONFIRMATION_TIMEOUT
}

enum DisputeDecision {
  BUYER
  SELLER
}

enum EvidenceContext {
  PAYMENT_RECEIPT
  DISPUTE
}

enum EvidenceKind {
  FILE
  BANK_REFERENCE
  NOTE
}

enum AuditOutcome {
  SUCCESS
  REJECTED
  ERROR
}

// ───────────── Identity (F-01, F-11) ─────────────

/// One user = one Stellar address proven by signature.
model User {
  id            String   @id @default(uuid(7)) @db.Uuid
  walletAddress String   @unique @db.VarChar(56)
  displayName   String?  @db.VarChar(40)
  createdAt     DateTime @default(now()) @db.Timestamptz(3)
  updatedAt     DateTime @updatedAt @db.Timestamptz(3)

  sessions        Session[]
  paymentAccounts PaymentAccount[]
  offers          Offer[]
  ordersAsBuyer   Order[]                   @relation("OrderBuyer")
  ordersAsSeller  Order[]                   @relation("OrderSeller")
  transitions     OrderTransition[]
  escrowTxs       EscrowTransaction[]
  messages        ChatMessage[]
  evidence        Evidence[]
  declarations    CancellationDeclaration[]
  disputesOpened  Dispute[]                 @relation("DisputeOpener")
  disputesDecided Dispute[]                 @relation("DisputeDecider")
  auditLogs       AuditLog[]
}

/// Single-use sign-in nonce.
model AuthChallenge {
  id            String    @id @default(uuid(7)) @db.Uuid
  walletAddress String    @db.VarChar(56)
  message       String
  expiresAt     DateTime  @db.Timestamptz(3)
  consumedAt    DateTime? @db.Timestamptz(3)
  createdAt     DateTime  @default(now()) @db.Timestamptz(3)

  @@index([walletAddress, createdAt])
  @@index([expiresAt])
}

model Session {
  id        String    @id @default(uuid(7)) @db.Uuid
  userId    String    @db.Uuid
  /// SHA-256 of the cookie token. The token itself is never stored.
  tokenHash String    @unique @db.Char(64)
  expiresAt DateTime  @db.Timestamptz(3)
  revokedAt DateTime? @db.Timestamptz(3)
  createdAt DateTime  @default(now()) @db.Timestamptz(3)

  user User @relation(fields: [userId], references: [id], onDelete: Restrict)

  @@index([userId])
  @@index([expiresAt])
}

/// Where a seller receives fiat. Details are encrypted.
model PaymentAccount {
  id                String    @id @default(uuid(7)) @db.Uuid
  userId            String    @db.Uuid
  methodCode        String    @db.VarChar(32)
  fiatCurrency      String    @db.Char(3)
  label             String    @db.VarChar(40)
  detailsCiphertext String
  archivedAt        DateTime? @db.Timestamptz(3)
  createdAt         DateTime  @default(now()) @db.Timestamptz(3)
  updatedAt         DateTime  @updatedAt @db.Timestamptz(3)

  user                User                 @relation(fields: [userId], references: [id], onDelete: Restrict)
  offerPaymentMethods OfferPaymentMethod[]

  @@index([userId, archivedAt])
}

// ───────────── Offers (F-02) ─────────────

model Offer {
  id                   String         @id @default(uuid(7)) @db.Uuid
  authorId             String         @db.Uuid
  direction            OfferDirection
  status               OfferStatus    @default(ACTIVE)
  assetCode            String         @db.VarChar(12)
  assetIssuer          String         @db.VarChar(56)
  fiatCurrency         String         @db.Char(3)
  /// Fiat units per 1 asset unit.
  price                Decimal        @db.Decimal(20, 6)
  minAmount            Decimal        @db.Decimal(20, 7)
  maxAmount            Decimal        @db.Decimal(20, 7)
  totalAmount          Decimal        @db.Decimal(20, 7)
  availableAmount      Decimal        @db.Decimal(20, 7)
  paymentWindowMinutes Int
  withdrawnAt          DateTime?      @db.Timestamptz(3)
  createdAt            DateTime       @default(now()) @db.Timestamptz(3)
  updatedAt            DateTime       @updatedAt @db.Timestamptz(3)

  author         User                 @relation(fields: [authorId], references: [id], onDelete: Restrict)
  paymentMethods OfferPaymentMethod[]
  orders         Order[]

  @@index([status, direction, fiatCurrency, createdAt])
  @@index([authorId, createdAt])
}

model OfferPaymentMethod {
  offerId          String  @db.Uuid
  methodCode       String  @db.VarChar(32)
  /// Required for SELL offers (the author is the seller); null for BUY offers.
  paymentAccountId String? @db.Uuid

  offer          Offer           @relation(fields: [offerId], references: [id], onDelete: Restrict)
  paymentAccount PaymentAccount? @relation(fields: [paymentAccountId], references: [id], onDelete: Restrict)

  @@id([offerId, methodCode])
  @@index([paymentAccountId])
}

// ───────────── Orders (F-03) ─────────────

/// Conditions are frozen at creation (BR-07); only the operational block changes.
model Order {
  id             String @id @default(uuid(7)) @db.Uuid
  offerId        String @db.Uuid
  buyerId        String @db.Uuid
  sellerId       String @db.Uuid
  /// Made by the browser: a repeated request does not create two orders.
  idempotencyKey String @unique @db.Uuid

  // Frozen conditions
  buyerAddress             String  @db.VarChar(56)
  sellerAddress            String  @db.VarChar(56)
  assetCode                String  @db.VarChar(12)
  assetIssuer              String  @db.VarChar(56)
  assetAmount              Decimal @db.Decimal(20, 7)
  fiatCurrency             String  @db.Char(3)
  fiatAmount               Decimal @db.Decimal(20, 2)
  price                    Decimal @db.Decimal(20, 6)
  paymentMethodCode        String  @db.VarChar(32)
  paymentDetailsCiphertext String
  protocolFeePercent       Decimal @db.Decimal(5, 2)
  platformFeePercent       Decimal @db.Decimal(5, 2)
  estimatedNetAmount       Decimal @db.Decimal(20, 7)
  paymentWindowMinutes     Int

  // Operational
  state                  OrderState        @default(CREATED)
  version                Int               @default(0)
  settlementIntent       SettlementIntent?
  settlementIntentAt     DateTime?         @db.Timestamptz(3)
  depositDeadlineAt      DateTime          @db.Timestamptz(3)
  paymentDeadlineAt      DateTime?         @db.Timestamptz(3)
  confirmationDeadlineAt DateTime?         @db.Timestamptz(3)
  closedAt               DateTime?         @db.Timestamptz(3)
  /// Integrity hold: no new action and no further move until an operator reviews it. Never a state (F-13 #59).
  holdAt                 DateTime?         @db.Timestamptz(3)
  holdCode               String?           @db.VarChar(80)
  createdAt              DateTime          @default(now()) @db.Timestamptz(3)
  updatedAt              DateTime          @updatedAt @db.Timestamptz(3)

  offer                   Offer                    @relation(fields: [offerId], references: [id], onDelete: Restrict)
  buyer                   User                     @relation("OrderBuyer", fields: [buyerId], references: [id], onDelete: Restrict)
  seller                  User                     @relation("OrderSeller", fields: [sellerId], references: [id], onDelete: Restrict)
  transitions             OrderTransition[]
  escrow                  Escrow?
  escrowTransactions      EscrowTransaction[]
  moneyMovements          MoneyMovement[]
  webhookEvents           WebhookEvent[]
  messages                ChatMessage[]
  evidence                Evidence[]
  dispute                 Dispute?
  cancellationDeclaration CancellationDeclaration?

  @@index([buyerId, state, createdAt])
  @@index([sellerId, state, createdAt])
  @@index([offerId])
  @@index([state, depositDeadlineAt])
  @@index([state, paymentDeadlineAt])
  @@index([state, confirmationDeadlineAt])
}

/// Append-only (BR-16). Written in the same DB transaction as Order.state.
model OrderTransition {
  id                  String           @id @default(uuid(7)) @db.Uuid
  orderId             String           @db.Uuid
  /// Equals Order.version after the change.
  sequence            Int
  fromState           OrderState?
  toState             OrderState
  actorRole           ActorRole
  /// Null only when actorRole is PLATFORM.
  actorId             String?          @db.Uuid
  reason              TransitionReason
  escrowTransactionId String?          @db.Uuid
  requestId           String           @db.VarChar(64)
  createdAt           DateTime         @default(now()) @db.Timestamptz(3)

  order             Order              @relation(fields: [orderId], references: [id], onDelete: Restrict)
  actor             User?              @relation(fields: [actorId], references: [id], onDelete: Restrict)
  escrowTransaction EscrowTransaction? @relation(fields: [escrowTransactionId], references: [id], onDelete: Restrict)

  @@unique([orderId, sequence])
  @@index([actorId])
  @@index([escrowTransactionId])
}

// ───────────── Custody (F-04, F-13) ─────────────

/// Reference to a Trustless Work escrow. Balance, roles, milestones and flags are
/// NOT stored: they are fetched from Trustless Work by contractId.
model Escrow {
  id              String    @id @default(uuid(7)) @db.Uuid
  orderId         String    @unique @db.Uuid
  contractId      String    @unique @db.VarChar(56)
  network         String    @db.VarChar(16)
  type            String    @default("single-release") @db.VarChar(16)
  contractVersion String    @default("v2") @db.VarChar(8)
  deployTxHash    String    @unique @db.Char(64)
  createdAt       DateTime  @default(now()) @db.Timestamptz(3)
  /// When our last reconciliation of it started: not escrow data (OD-T19), it orders the scheduler (F-13).
  reconciledAt    DateTime? @db.Timestamptz(3)

  order          Order               @relation(fields: [orderId], references: [id], onDelete: Restrict)
  transactions   EscrowTransaction[]
  moneyMovements MoneyMovement[]

  @@index([reconciledAt])
}

/// Every escrow transaction the server built, whoever signs it.
model EscrowTransaction {
  id            String         @id @default(uuid(7)) @db.Uuid
  orderId       String         @db.Uuid
  escrowId      String?        @db.Uuid
  /// Known at build time, before the Escrow row exists (deploy).
  contractId    String?        @db.VarChar(56)
  action        EscrowAction
  status        EscrowTxStatus @default(BUILT)
  signerRole    ActorRole
  signerAddress String         @db.VarChar(56)
  requestedById String?        @db.Uuid
  txHash        String         @unique @db.Char(64)
  /// Cleared when the transaction reaches a final status.
  unsignedXdr   String?
  ledgerSeq     BigInt?
  errorCode     String?        @db.VarChar(80)
  twTraceId     String?        @db.VarChar(80)
  requestId     String         @db.VarChar(64)
  builtAt       DateTime       @default(now()) @db.Timestamptz(3)
  expiresAt     DateTime       @db.Timestamptz(3)
  submittedAt   DateTime?      @db.Timestamptz(3)
  confirmedAt   DateTime?      @db.Timestamptz(3)
  failedAt      DateTime?      @db.Timestamptz(3)

  order       Order             @relation(fields: [orderId], references: [id], onDelete: Restrict)
  escrow      Escrow?           @relation(fields: [escrowId], references: [id], onDelete: Restrict)
  requestedBy User?             @relation(fields: [requestedById], references: [id], onDelete: Restrict)
  transitions OrderTransition[]

  @@index([orderId, builtAt])
  @@index([status, submittedAt])
  @@index([escrowId])
}

/// Webhook inbox: envelope only. `data.escrow` is never persisted.
model WebhookEvent {
  /// Envelope id from Trustless Work: the deduplication key.
  id          String        @id @db.VarChar(80)
  type        String        @db.VarChar(64)
  network     String        @db.VarChar(16)
  contractId  String?       @db.VarChar(56)
  orderId     String?       @db.Uuid
  txHash      String?       @db.Char(64)
  ledgerSeq   BigInt?
  txIndex     Int?
  eventIndex  Int?
  occurredAt  DateTime      @db.Timestamptz(3)
  receivedAt  DateTime      @default(now()) @db.Timestamptz(3)
  status      WebhookStatus @default(RECEIVED)
  attempts    Int           @default(0)
  processedAt DateTime?     @db.Timestamptz(3)
  lastError   String?       @db.VarChar(200)

  order Order? @relation(fields: [orderId], references: [id], onDelete: Restrict)

  @@index([status, receivedAt])
  @@index([contractId, ledgerSeq])
  @@index([orderId])
}

/// Append-only ledger of confirmed on-chain movements.
model MoneyMovement {
  id          String            @id @default(uuid(7)) @db.Uuid
  orderId     String            @db.Uuid
  escrowId    String            @db.Uuid
  kind        MoneyMovementKind
  amount      Decimal           @db.Decimal(20, 7)
  assetCode   String            @db.VarChar(12)
  assetIssuer String            @db.VarChar(56)
  fromAddress String            @db.VarChar(56)
  toAddress   String            @db.VarChar(56)
  txHash      String            @db.Char(64)
  ledgerSeq   BigInt
  occurredAt  DateTime          @db.Timestamptz(3)
  createdAt   DateTime          @default(now()) @db.Timestamptz(3)

  order  Order  @relation(fields: [orderId], references: [id], onDelete: Restrict)
  escrow Escrow @relation(fields: [escrowId], references: [id], onDelete: Restrict)

  /// One transaction can pay into the escrows of two orders (a contract can do that): each keeps its row.
  @@unique([escrowId, txHash, kind])
  @@index([orderId, occurredAt])
}

// ───────────── Payment, cancellation, disputes (F-05, F-06, F-07) ─────────────

model ChatMessage {
  id        String   @id @default(uuid(7)) @db.Uuid
  orderId   String   @db.Uuid
  authorId  String   @db.Uuid
  body      String   @db.VarChar(1000)
  createdAt DateTime @default(now()) @db.Timestamptz(3)

  order  Order @relation(fields: [orderId], references: [id], onDelete: Restrict)
  author User  @relation(fields: [authorId], references: [id], onDelete: Restrict)

  @@index([orderId, createdAt])
  @@index([authorId])
}

model CancellationDeclaration {
  id          String   @id @default(uuid(7)) @db.Uuid
  orderId     String   @unique @db.Uuid
  buyerId     String   @db.Uuid
  textVersion String   @db.VarChar(16)
  declaredAt  DateTime @default(now()) @db.Timestamptz(3)

  order Order @relation(fields: [orderId], references: [id], onDelete: Restrict)
  buyer User  @relation(fields: [buyerId], references: [id], onDelete: Restrict)

  @@index([buyerId])
}

model Dispute {
  id           String           @id @default(uuid(7)) @db.Uuid
  orderId      String           @unique @db.Uuid
  reason       DisputeReason
  openedByRole ActorRole
  /// Null when the platform opened it (confirmation timeout).
  openedById   String?          @db.Uuid
  openedAt     DateTime         @default(now()) @db.Timestamptz(3)
  slaAlertedAt DateTime?        @db.Timestamptz(3)
  decision     DisputeDecision?
  decisionNote String?          @db.VarChar(1000)
  decidedById  String?          @db.Uuid
  decidedAt    DateTime?        @db.Timestamptz(3)

  order     Order      @relation(fields: [orderId], references: [id], onDelete: Restrict)
  openedBy  User?      @relation("DisputeOpener", fields: [openedById], references: [id], onDelete: Restrict)
  decidedBy User?      @relation("DisputeDecider", fields: [decidedById], references: [id], onDelete: Restrict)
  evidence  Evidence[]

  @@index([decidedAt, openedAt])
  @@index([openedById])
  @@index([decidedById])
}

/// Append-only. Files live in object storage; this row proves what was submitted.
model Evidence {
  id             String          @id @default(uuid(7)) @db.Uuid
  orderId        String          @db.Uuid
  disputeId      String?         @db.Uuid
  submittedById  String          @db.Uuid
  context        EvidenceContext
  kind           EvidenceKind
  /// BANK_REFERENCE and NOTE only, encrypted.
  textCiphertext String?
  /// FILE only.
  storageKey     String?         @unique @db.VarChar(200)
  fileName       String?         @db.VarChar(120)
  mimeType       String?         @db.VarChar(40)
  sizeBytes      Int?
  sha256         String?         @db.Char(64)
  createdAt      DateTime        @default(now()) @db.Timestamptz(3)

  order       Order    @relation(fields: [orderId], references: [id], onDelete: Restrict)
  dispute     Dispute? @relation(fields: [disputeId], references: [id], onDelete: Restrict)
  submittedBy User     @relation(fields: [submittedById], references: [id], onDelete: Restrict)

  @@index([orderId, createdAt])
  @@index([disputeId])
  @@index([submittedById])
}

// ───────────── Audit (F-09) ─────────────

/// Append-only log of every mutating request, including rejected ones.
model AuditLog {
  id         String       @id @default(uuid(7)) @db.Uuid
  requestId  String       @db.VarChar(64)
  actorRole  ActorRole?
  actorId    String?      @db.Uuid
  action     String       @db.VarChar(64)
  entityType String       @db.VarChar(32)
  entityId   String?      @db.VarChar(80)
  outcome    AuditOutcome
  errorCode  String?      @db.VarChar(80)
  metadata   Json?
  createdAt  DateTime     @default(now()) @db.Timestamptz(3)

  actor User? @relation(fields: [actorId], references: [id], onDelete: Restrict)

  @@index([entityType, entityId, createdAt])
  @@index([actorId, createdAt])
  @@index([requestId])
}
```

## 6. Constraints outside Prisma

Added by hand to the first migration. They make the rules hold even if the application code
has a bug.

```sql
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
```

# Decisions

Register of open and resolved decisions. Every `[NEEDS CLARIFICATION]` in a spec SHOULD
point to an entry here, and `/speckit.clarify` closes entries by moving them to
**Resolved** with the date and the answer.

- **OD-B** = business decision. Owner: product. Closing one may require amending
  [`business-context.md`](business-context.md).
- **OD-T** = technical decision. Owner: engineering. Closed in the `plan.md` of the
  feature that needs it, then recorded here.

An open decision **blocks** the features listed in its _Blocks_ column (see
[`feature-map.md`](feature-map.md)) at the `/speckit.plan` step.

## Open — business

_None currently open (all v1 business decisions `OD-B01`–`OD-B15` resolved on 2026-12-23)._

## Open — technical

| ID | Question | Related | Options | Blocks |
| --- | --- | --- | --- | --- |
| OD-T13 | **Mainnet key custody** for the server hot keys (platform wallet, settlement resolver). Testnet uses `serverEnv` secrets. | G-09 | a) Cloud KMS / HSM signing · b) Dedicated signing service | Mainnet launch |
| OD-T17 | **Mainnet network fees**: Cavos accounts hold 0 XLM and Trustless Work rejects fee-bump envelopes (TW-TX-6), so each user needs XLM to sign escrow actions. | `engineering/identity-and-wallet.md` §4 | a) Platform tops up a small XLM amount · b) User funds it · c) Trustless Work or Cavos supports sponsorship | Mainnet launch |

## Resolved

| ID | Decision | Date |
| --- | --- | --- |
| RD-01 | Project documentation and agent context are written in **English**. | 2026-12-23 |
| RD-02 | Target source layout is **`src/`** with vertical slices in `src/features/*`. Existing root code moves in F-00. | 2026-12-23 |
| RD-03 | Rules in `.cursor/rules/` are **adapted** to this project: intent kept, foreign domains removed, paths fixed. | 2026-12-23 |
| RD-04 | Brand primary color is **`#006EE6`** (`oklch(0.559 0.201 257.276)`). | 2026-12-23 |
| RD-05 | Custody is implemented with **Trustless Work single-release escrows**, one per order. | 2026-12-23 |
| OD-B01 | **Seller cancellation in `CREATED`:** allowed freely before any deposit (`BR-11` v1.1.0); forbidden once `IN_CUSTODY`. | 2026-12-23 |
| OD-B02 | **Time windows (`BR-08`):** hybrid — each offer configures its payment window (e.g. 15 / 30 / 60 min); platform fixes deposit (15 min) and confirmation (60 min) windows. | 2026-12-23 |
| OD-B03 | **Dispute SLA (`BR-08` vs `BR-14`):** internal operational SLA (48 h alert) with **no** automatic state transition; asset stays in custody until arbiter resolves. | 2026-12-23 |
| OD-B04 | **Buyer cancellation guard (`BR-10`):** requires an explicit user confirmation/declaration in UI & API payload stating no money was sent before cancelling. | 2026-12-23 |
| OD-B05 | **Fees (`BR-02`):** `BR-02` amended in `business-context.md` v1.1.0 to allow protocol and platform fees disclosed in the fixed order conditions upon release; principal goes only to buyer or seller. | 2026-12-23 |
| OD-B06 | **Arbiter (`§2`, `BR-15`):** platform operator/team using a dedicated arbiter Stellar wallet that is never buyer or seller on any order. | 2026-12-23 |
| OD-B07 | **Dispute evidence (`BR-15`):** receipt files (image/PDF), bank reference strings, and text notes submitted by buyer or seller while `IN_DISPUTE` until the arbiter records a decision. | 2026-12-23 |
| OD-B08 | **Offer model (`§3`):** fixed price, min/max order bounds backed by a depletable liquidity pool (multiple orders until liquidity is exhausted), closed catalog of fiat currencies and payment methods. | 2026-12-23 |
| OD-B09 | **Seller payment details visibility (`BR-01`):** revealed to the buyer **only** once the order reaches `IN_CUSTODY`; offers and `CREATED` orders show only the payment method type. | 2026-12-23 |
| OD-B10 | **Offer directions in v1 (`§2`):** both **sell offers** and **buy offers** ship in v1; seller/buyer role is determined by who delivers the asset. | 2026-12-23 |
| OD-B11 | **v1 scope boundaries:** basic **in-order chat** between buyer and seller is **in scope**; KYC, reputation scores, and external notifications (email/push) are **out of scope** for v1. | 2026-12-23 |
| OD-T06 | **Test runner:** Vitest (`pnpm test`, `pnpm test:watch`), installed in F-00 and enforced before build. | 2026-12-23 |
| OD-T07 | **Client/validation/env foundation:** TanStack Query, Zod, React Hook Form (`@hookform/resolvers`), and `@t3-oss/env-nextjs`, installed and wired in F-00. | 2026-12-23 |
| OD-B12 | **Fees on every settlement (`BR-02`):** Trustless Work charges protocol and platform fees on dispute resolution too, so the disclosed fees apply to release **and** to a return to the seller. `BR-02` amended in `business-context.md` v1.2.0. | 2026-12-23 |
| OD-B13 | **Platform fee value:** configurable per environment (server variable `platformFeePercent`) and frozen into each order at creation (BR-07). Whole percents only since `OD-B16`. | 2026-12-23 |
| OD-T03 | **Signers:** the **seller deploys and funds** the escrow at the deposit step (two signatures; no escrow exists while `CREATED`, no platform key needed). The seller is approver **and** release signer and confirms with one atomic `approve-and-release-milestones`. | 2026-12-23 |
| OD-T04 | **Cancellation with custody:** the platform wallet opens the on-chain dispute and a dedicated **settlement resolver** wallet (`disputeResolvers[1]`, server key) resolves 100 % of the balance to the seller; the order goes `IN_CUSTODY` → `CANCELLED` with no intermediate state. The human arbiter only resolves party and timeout disputes. | 2026-12-23 |
| OD-T08 | **Network and asset:** Stellar Testnet with Testnet USDC only; v2 has no mainnet yet. Mainnet is a future decision. | 2026-12-23 |
| OD-T10 | **Trustless Work client:** `@trustless-work/escrow-js` (beta, pinned to the exact version `1.0.0-beta.4` in `package.json`: a beta may change its API in any release) on the server only, behind `src/lib/trustless-work/`. The React SDK is not used because it exposes the API key in the browser. | 2026-12-23 |
| OD-T11 | **State sync:** order transitions are confirmed from on-chain effects (post-submit polling, signed webhooks or reconciliation through the events endpoint, whichever first, idempotently). Deposit verification and terminal transitions read chain-authoritative endpoints. | 2026-12-23 |
| OD-T14 | **Payment notice on-chain:** the buyer signs `change-milestone-status` (`payment_marked`, optional opaque evidence reference); the order moves to `PAYMENT_MARKED` once confirmed. | 2026-12-23 |
| OD-T15 | **System-initiated disputes** (`BR-12` timeout, cancellations with custody) are signed by the platform wallet (`roles.platform`) with a server-held key. | 2026-12-23 |
| RD-06 | **Provider-agnostic template:** no hosting, database, storage or auth vendor is mandatory. Only Cavos and Trustless Work are fixed. | 2026-12-23 |
| RD-07 | **One GitHub epic per feature** of `feature-map.md`, with sub-issues. Specs stay in `specs/`; issues track the work. | 2026-12-23 |
| RD-08 | **Actor names:** lowercase in code (`src/domain/order.ts`), uppercase in the database (`ActorRole`), translated in one place, `src/lib/db/actor-role.ts`. | 2026-12-23 |
| RD-09 | **Rounding:** each fee is rounded down to 7 decimals and the receiver gets the remainder, as the escrow contract does; fiat amounts round to 2 decimals, half up. | 2026-12-23 |
| OD-B14 | **Payment receipt:** the buyer may attach an image, PDF or bank reference when marking the order paid. It is optional and never proof (BR-05). Extends `OD-B07`. | 2026-12-23 |
| OD-B15 | **Added to v1:** landing / Get Started page, basic dashboard and basic profile with payment accounts. | 2026-12-23 |
| OD-T01 | **Identity:** Cavos hosted login (Google, GitHub, email code) creates the Stellar wallet; the app session is issued after verifying a challenge signed by that wallet. The user's identity is the wallet address. Own-identity providers (Supabase, Clerk…) are discarded: they tie the template to a vendor and break Cavos social recovery. | 2026-12-23 |
| OD-T02 | **Persistence:** PostgreSQL through `DATABASE_URL`, with **Prisma ORM 7**. Prisma 8 was released the same week as a full rewrite; moving to it is a later decision. | 2026-12-23 |
| OD-T05 | **Time limits and reconciliation:** one idempotent route, `GET /api/cron/tick`, protected by `CRON_SECRET` and called every minute by any scheduler. The server also checks deadlines on every action, so a late tick never allows a late action. | 2026-12-23 |
| OD-T09 | **Order status style:** a neutral chip with the state name and a dot in an existing token. No new colors (`design/ui-style-guide.md` §5.7). | 2026-12-23 |
| OD-T12 | **Wallet kit:** `@cavos/kit@^0.6.1` with embedded Stellar wallets. Replaces the external wallet options (Stellar Wallets Kit, Freighter). | 2026-12-23 |
| OD-T16 | **Network fees on testnet:** friendbot gives each user XLM during onboarding. See `OD-T17` for mainnet. | 2026-12-23 |
| OD-T18 | **File storage:** any S3-compatible private bucket. Files pass through the server, which checks type, size and hash (`engineering/evidence.md`). | 2026-12-23 |
| OD-T19 | **Escrow data:** the database keeps only a reference (`contractId`, network, type, deploy hash). Details are always fetched from Trustless Work, the source of truth. | 2026-12-23 |
| OD-T20 | **Webhooks store the envelope only.** Processing fetches the current state by `contractId` instead of trusting `data.escrow`, which describes delivery time (TW-WH-10). | 2026-12-23 |
| OD-B16 | **Platform fee, whole percents only:** `PLATFORM_FEE_PERCENT` is a whole number from 0 to 99. Trustless Work refuses a `platformFee` with decimals (400, measured on testnet), so no escrow could be created. Narrows `OD-B13`. | 2026-12-24 |
| OD-B17 | **Fees on a returned excess (`BR-02`, G-11):** `withdraw-remaining-funds` charges both fees, and the seller, who receives the excess, bears them. The seller is told before depositing. `BR-02` amended in `business-context.md` v1.3.0. | 2026-12-24 |
| OD-B18 | **Text evidence limit:** at most 5 bank references and 5 notes per person and order. | 2026-12-24 |
| OD-B19 | **Hold (G-14):** an unexpected on-chain action always raises an integrity alert. It also puts the order on hold only if it moved money, changed a role or the escrow's configuration, or came from the platform's keys. Otherwise one party could freeze the other's money. A hold is a mark on the order, never a state. | 2026-12-24 |
| OD-B20 | **During and after a hold (`BR-08`):** no time limit acts on a held order. An operator checks the chain and lifts the hold with an audited command, `pnpm orders:lift-hold`; then the normal rules and time limits apply again. The command never sets a state. | 2026-12-24 |
| OD-B21 | **How long the buyer sees the payment details (`BR-01`):** while the order is open: `IN_CUSTODY`, `PAYMENT_MARKED` and `IN_DISPUTE`. Hidden once it is `COMPLETED` or `CANCELLED`. Completes `OD-B09`. | 2026-12-25 |
| OD-B22 | **Smallest excess returned (`BR-02`):** 0.01 of the asset. A smaller one stays in the escrow, because each return costs the platform a network fee and anyone can send dust. `BR-02` amended in `business-context.md` v1.4.0. | 2026-12-25 |
| OD-B23 | **Late deposits (`BR-02`):** a completed order is watched for 7 days. An excess that arrives later is not returned automatically; it needs an operator. | 2026-12-25 |
| OD-B24 | **Repeated cancellations (G-15, `BR-10`):** a user with 3 orders that reached custody as buyer and were cancelled by them or by the payment time limit, accepted within 24 hours, cannot be the buyer of a new order until 24 hours after the third. A cancellation in `CREATED`, by the seller or by the deposit time limit never counts. `BR-10` amended in `business-context.md` v1.5.0 (`specs/012-cancellation-time-limits/research.md` §9). | 2027-01-01 |
| OD-B25 | **Disputes after the payment time limit (`BR-09`, `BR-13`):** from the payment deadline on, no party may open a dispute in `IN_CUSTODY`; one sent from a wallet raises an alert without a hold and the payment time limit returns the asset. A dispute that landed before the deadline still wins. Accepted risk: a buyer who paid and did not mark it loses the arbiter, so the order room tells the buyer in the last 5 minutes. `BR-09` and `BR-13` amended in v1.5.0. | 2027-01-01 |
| OD-B26 | **Deposits on a cancelled order (`BR-02`):** the same rule as a completed order: funds that no settlement paid (a partial deposit below 0.01 left at cancellation, or a deposit that arrives after it) return to the seller minus fees from 0.01 and up to 7 days after the order closes; smaller or later ones need an operator. Extends `OD-B22` and `OD-B23`. `BR-02` amended in v1.5.0. | 2027-01-01 |
| OD-T21 | **Traceability:** order history, money movements, evidence and audit log are append-only, enforced by database triggers, and linked by `requestId` and `txHash` (`engineering/data-model.md` §3). | 2026-12-23 |

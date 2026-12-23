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

_None currently open (all v1 business decisions `OD-B01`–`OD-B13` resolved on 2026-12-23)._

## Open — technical

| ID | Question | Related | Options | Blocks |
| --- | --- | --- | --- | --- |
| OD-T01 | **Identity**: email/OAuth account with a linked Stellar wallet, or wallet-only (SEP-10)? The login and signup screens already show email, GitHub and Google. | §2 | a) Account + linked wallet · b) Wallet-only | F-01 |
| OD-T02 | **Persistence** for users, offers, orders, state history, order chat, evidence, escrow transactions and the webhook inbox. | BR-16 | a) Supabase Postgres · b) Other managed Postgres | F-01 |
| OD-T05 | **Time-limit enforcement** off-chain (G-02) and webhook reconciliation: scheduler type and failure handling. | BR-08, BR-09, BR-12 | a) Vercel Cron · b) Queue with delayed messages · c) Database-scheduled job | F-06 |
| OD-T09 | **Order status colors**: the brandbook has no status tokens yet. | `DESIGN_SYSTEM.mdc` | — | F-03 |
| OD-T12 | **Wallet kit** for connecting and signing in the browser. | `escrow-integration.md` §6 | a) Stellar Wallets Kit (multi-wallet) · b) Freighter API only | F-01, F-04 |
| OD-T13 | **Mainnet key custody** for the server hot keys (platform wallet, settlement resolver). Testnet uses `serverEnv` secrets. | G-09 | a) Cloud KMS / HSM signing · b) Dedicated signing service | Mainnet launch |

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
| OD-B13 | **Platform fee value:** configurable per environment (server variable `platformFeePercent`, ≤ 2 decimals) and frozen into each order at creation (BR-07). | 2026-12-23 |
| OD-T03 | **Signers:** the **seller deploys and funds** the escrow at the deposit step (two signatures; no escrow exists while `CREATED`, no platform key needed). The seller is approver **and** release signer and confirms with one atomic `approve-and-release-milestones`. | 2026-12-23 |
| OD-T04 | **Cancellation with custody:** the platform wallet opens the on-chain dispute and a dedicated **settlement resolver** wallet (`disputeResolvers[1]`, server key) resolves 100 % of the balance to the seller; the order goes `IN_CUSTODY` → `CANCELLED` with no intermediate state. The human arbiter only resolves party and timeout disputes. | 2026-12-23 |
| OD-T08 | **Network and asset:** Stellar Testnet with Testnet USDC only; v2 has no mainnet yet. Mainnet is a future decision. | 2026-12-23 |
| OD-T10 | **Trustless Work client:** `@trustless-work/escrow-js` (beta) on the server only, behind `src/lib/trustless-work/`. The React SDK is not used because it exposes the API key in the browser. | 2026-12-23 |
| OD-T11 | **State sync:** order transitions are confirmed from on-chain effects (post-submit polling, signed webhooks or reconciliation through the events endpoint, whichever first, idempotently). Deposit verification and terminal transitions read chain-authoritative endpoints. | 2026-12-23 |
| OD-T14 | **Payment notice on-chain:** the buyer signs `change-milestone-status` (`payment_marked`, optional opaque evidence reference); the order moves to `PAYMENT_MARKED` once confirmed. | 2026-12-23 |
| OD-T15 | **System-initiated disputes** (`BR-12` timeout, cancellations with custody) are signed by the platform wallet (`roles.platform`) with a server-held key. | 2026-12-23 |

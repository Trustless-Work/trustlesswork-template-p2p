# Feature Map

Planned features in build order. Each becomes one `/speckit.specify` run, one branch
(`<nnn>-<slug>`), one `specs/<nnn>-<slug>/` directory and **one GitHub epic**. This map
defines **scope and order only**; requirements live in each feature's `spec.md`. Actor
actions (`B-*`, `S-*`, `A-*`, `P-*`) are defined in [`domain-model.md`](domain-model.md) §3.

Feature ids are stable names, not an order: **build in phase order**. Do not start
`/speckit.plan` for a feature while an open decision in _Blocked by_ remains open
(see [`decisions.md`](decisions.md)).

## Features

| Phase | ID | Feature | Scope (business) | Actions | Rules covered | Depends on | Blocked by |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | F-00 | Foundation | Move code to `src/`, typed env registry, Vitest, TanStack Query + Zod + React Hook Form, canonical domain vocabulary, CI. No user-facing change. | — | — | — | — |
| 1 | F-09 | Data layer and traceability | Prisma schema and first migration ([`data-model.md`](../engineering/data-model.md)), append-only tables, local services with Docker Compose, request ids, audit log, encryption of personal data. | — | BR-16 (storage) | F-00 | — |
| 2 | F-08 | Landing and Get Started | Public page that explains the template, credits Trustless Work and Cavos, and links to the README, docs and repository ([`app-flow.md`](app-flow.md) §3). | — | — | F-00 | — |
| 3 | F-01 | Identity and wallet | Cavos sign-in on the existing screens, app session by wallet signature, wallet onboarding (XLM, trustline, backup), app shell, arbiter permission ([`identity-and-wallet.md`](../engineering/identity-and-wallet.md)). | — | §2 | F-09 | — |
| 4 | F-11 | Profile and payment accounts | Display name, wallet summary, encrypted payment accounts where sellers receive fiat. | — | — | F-01 | — |
| 5 | F-02 | Offers | Publish, browse and withdraw sell and buy offers (`OD-B10`) with fixed price, min/max per order, depletable liquidity, closed catalog (`OD-B08`) and payment window (`OD-B02`). | B-2, S-2 | §2, §3, §4.1 | F-11 | — |
| 6 | F-03 | Orders and state machine | Accept an offer into an order with frozen conditions, disclosed fees (`OD-B12`, `OD-B13`) and windows; closed §5 state machine in `src/domain/`; atomic history; order room. | B-1, S-1, P-1 | §4.2, §5, BR-07, BR-16 | F-02 | — |
| 7 | F-04 | Custody | Server escrow adapter (`OD-T10`); platform wallets; build/verify/relay; seller deploys and funds; deposit verification; escrow panel fetched from Trustless Work (`OD-T19`). | S-4, P-2, P-3 | §4.3, BR-01, BR-02, BR-03 | F-03 | — |
| 8 | F-13 | Webhooks and reconciliation | Signed webhook receiver, envelope inbox, idempotent confirmation, money ledger, scheduler route (`OD-T05`) and catch-up reads. | P-9 | BR-16 (confirmation) | F-04 | — |
| 9 | F-14 | Evidence and file storage | Private storage for images and PDFs, content checks, hash, authorized download ([`evidence.md`](../engineering/evidence.md)). | — | — | F-03 | — |
| 10 | F-05 | Payment, order chat and release | Reveal payment details only from `IN_CUSTODY` (`OD-B09`); chat (`OD-B11`); buyer marks paid on-chain (`OD-T14`) with optional receipt (`OD-B14`); seller confirms with atomic approve-and-release (`OD-T03`); excess return. | B-4, B-5, B-9, S-5, S-8, P-8 | §4.4–§4.7, BR-04, BR-05, BR-06 | F-13, F-14 | — |
| 11 | F-06 | Cancellation and time limits | Free cancel in `CREATED` (`OD-B01`); buyer cancel in `IN_CUSTODY` with declaration (`OD-B04`) and a 24-hour buyer pause after three (`OD-B24`); deposit and payment timeouts → `CANCELLED`, no dispute after the payment deadline (`OD-B25`); confirmation timeout → `IN_DISPUTE` (`OD-B02`); returns through the settlement resolver (`OD-T04`, `OD-T15`), late deposits on cancelled orders (`OD-B26`). | B-3, B-6, S-3, P-4 – P-7 | BR-08 – BR-12 | F-05 | — |
| 12 | F-07 | Disputes | Open a dispute from `IN_CUSTODY` or `PAYMENT_MARKED`; evidence until decision (`OD-B07`); arbiter console and resolve-dispute signing (`OD-B06`); 48 h SLA alert (`OD-B03`). | B-7, B-8, S-6, S-7, A-1 – A-3, P-10 | BR-13, BR-14, BR-15 | F-05 | — |
| 13 | F-10 | Dashboard | Actions waiting for the user, key figures and recent activity, from our own database ([`app-flow.md`](app-flow.md) §6). | — | — | F-06, F-07 | — |
| 14 | F-12 | Template readiness | Setup and deployment guide verified on a clean machine, end-to-end trades on testnet, security review, final README. | — | — | all | — |

**Explicitly out of v1 scope (`OD-B11`):** KYC, user reputation/ratings, external
notifications (email/push/SMS), mainnet (`OD-T08`), multi-release escrows, cross-chain
(CCTP) payouts, dashboard charts, several wallets per user.

## Rule coverage

Every business rule is owned by exactly one feature. A rule with no owner is a gap in
this map.

| Rule | Owner | Rule | Owner |
| --- | --- | --- | --- |
| BR-01 | F-04 | BR-09 | F-06 |
| BR-02 | F-04 | BR-10 | F-06 |
| BR-03 | F-04 | BR-11 | F-06 |
| BR-04 | F-05 | BR-12 | F-06 |
| BR-05 | F-05 | BR-13 | F-07 |
| BR-06 | F-05 | BR-14 | F-07 |
| BR-07 | F-03 | BR-15 | F-07 |
| BR-08 | F-06 | BR-16 | F-03 |

Later features MUST keep earlier rules true: F-03's state machine and history apply to
every transition added by F-04 to F-07.

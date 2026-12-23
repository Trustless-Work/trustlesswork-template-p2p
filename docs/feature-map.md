# Feature Map

Planned features in build order. Each becomes one `/speckit.specify` run, one branch
(`<nnn>-<slug>`) and one `specs/<nnn>-<slug>/` directory. This map defines **scope and
order only**; requirements live in each feature's `spec.md`. Actor actions (`B-*`, `S-*`,
`A-*`, `P-*`) are defined in [`domain-model.md`](domain-model.md) §3.

Do not start `/speckit.plan` for a feature while an open decision in its _Blocked by_
column remains open (see [`decisions.md`](decisions.md)).

## Features

| ID | Feature | Scope (business) | Actions | Rules covered | Depends on | Blocked by |
| --- | --- | --- | --- | --- | --- | --- |
| F-00 | Foundation | Move code to `src/`, typed env registry, Vitest runner, TanStack Query + Zod + React Hook Form foundation, lint/typecheck/test/build pipeline. No user-facing product change. | — | — | — | — |
| F-01 | Identity and wallet | Sign up, sign in, link and verify a Stellar wallet, trustline status for the asset, persistence baseline, arbiter permission. | — | §2 | F-00 | OD-T01, OD-T02, OD-T12 |
| F-02 | Offers | Publish, browse and withdraw both sell and buy offers (`OD-B10`) with fixed price, min/max per order, depletable liquidity pool, closed fiat/payment-method catalog (`OD-B08`), and offer-level payment window (`OD-B02`). | B-2, S-2 | §2, §3, §4.1 | F-01 | — |
| F-03 | Orders and state machine | Accept an offer into an order with frozen conditions, disclosed fees (`OD-B12`, `OD-B13`) and windows; wallet and trustline checks; closed §5 state machine in `src/domain/`; atomic state history with actor and time. | B-1, S-1, P-1 | §4.2, §5, BR-07, BR-16 | F-02 | OD-T09 |
| F-04 | Custody | Server escrow adapter (`OD-T10`); seller deploys and funds the escrow; transaction build/verify/relay; deposit verification; webhook receiver and inbox; reconciliation reads. | S-4, P-2, P-3, P-9 | §4.3, BR-01, BR-02, BR-03 | F-03 | — |
| F-05 | Payment, order chat, and release | Reveal seller payment details only from `IN_CUSTODY` (`OD-B09`); in-order chat (`OD-B11`); buyer marks paid on-chain (`OD-T14`); seller confirms with atomic approve-and-release (`OD-T03`); excess return. | B-4, B-5, B-9, S-5, S-8, P-8 | §4.4–§4.7, BR-04, BR-05, BR-06 | F-04 | — |
| F-06 | Cancellation and time limits | Free cancel in `CREATED` (`OD-B01`); buyer cancel in `IN_CUSTODY` with declaration (`OD-B04`); 15 min deposit and offer payment timeouts → `CANCELLED`; 60 min confirmation timeout → `IN_DISPUTE` (`OD-B02`); platform dispute + settlement resolver returns (`OD-T04`, `OD-T15`). | B-3, B-6, S-3, P-4 – P-7 | BR-08 – BR-12 | F-05 | OD-T05 |
| F-07 | Disputes | Open dispute from `IN_CUSTODY` or `PAYMENT_MARKED`; evidence until decision (`OD-B07`); arbiter console and resolve-dispute signing (`OD-B06`); 48 h SLA alert (`OD-B03`). | B-7, B-8, S-6, S-7, A-1 – A-3, P-10 | BR-13, BR-14, BR-15 | F-05 | — |

**Explicitly out of v1 scope (`OD-B11`):** KYC, user reputation/ratings, external
notifications (email/push/SMS), mainnet (`OD-T08`), multi-release escrows, cross-chain
(CCTP) payouts.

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

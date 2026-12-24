# Documentation

```
docs/
├── product/       What we build: rules, actors, screens, features, decisions
├── engineering/   How it works: architecture, database, sign-in, escrow, files
├── platforms/     Verified facts about Trustless Work and Cavos
├── design/        Design system and brand
└── guides/        Run it, deploy it, and use the tooling
```

New here? Read [`business-context.md`](product/business-context.md), then
[`app-flow.md`](product/app-flow.md), then [`setup.md`](guides/setup.md). Before non-trivial work, also
read the documents your feature lists in [`feature-map.md`](product/feature-map.md).

## product/ — what we build

| Document | Answers | Changes when |
| --- | --- | --- |
| [`business-context.md`](product/business-context.md) | What a P2P is, roles, flow, states, strict rules (`BR-xx`). **Canonical.** | Product owner amends it (version bump). |
| [`domain-model.md`](product/domain-model.md) | Actors, entities, every action per actor (`B-*`, `S-*`, `A-*`, `P-*`), permission matrix. | A business rule or decision changes an action. |
| [`app-flow.md`](product/app-flow.md) | Screens, routes and what each person sees in each state. | A screen or route changes. |
| [`feature-map.md`](product/feature-map.md) | Which features exist, their order, which rules and actions each owns. | A feature is added, split or reordered. |
| [`decisions.md`](product/decisions.md) | Open questions (`OD-Bxx`, `OD-Txx`) and resolved ones (`RD-xx`). | `/speckit.clarify` or a `plan.md` closes a decision. |

## engineering/ — how it works

| Document | Answers | Changes when |
| --- | --- | --- |
| [`architecture.md`](engineering/architecture.md) | System context, sources of truth, state-change path, `src/` layout. | A plan changes structure or boundaries. |
| [`data-model.md`](engineering/data-model.md) | Prisma schema, constraints, traceability. | The schema changes. |
| [`identity-and-wallet.md`](engineering/identity-and-wallet.md) | Sign-in with Cavos, app session, wallet onboarding, network fees. | An identity decision changes. |
| [`escrow-integration.md`](engineering/escrow-integration.md) | How custody runs on Trustless Work: wallets, roles, escrow config, fees, transitions, transaction handling, verification, webhooks, risks. | A custody decision changes. |
| [`evidence.md`](engineering/evidence.md) | Receipts, images and PDFs: limits, storage, access. | An evidence rule changes. |

## platforms/ — facts about what we depend on

| Document | Answers | Changes when |
| --- | --- | --- |
| [`trustless-work.md`](platforms/trustless-work.md) | Trustless Work v2 platform reference: roles, actions, reads, webhooks, JS SDK, fees, errors (`TW-*` facts). | Trustless Work changes (re-verify before each plan). |
| [`cavos.md`](platforms/cavos.md) | Cavos platform reference (`CV-*` facts). | Cavos changes (re-verify before each plan). |

## design/ — how it looks

| Document | Answers | Changes when |
| --- | --- | --- |
| [`ui-style-guide.md`](design/ui-style-guide.md) | Design system: style principles, typography, shape, components, patterns, states. **Binding for all UI.** | A style rule, component or pattern is added. |
| [`brandbook.md`](design/brandbook.md) | Logo, icon, color tokens. | A color token or brand asset is added. |

## guides/ — how to use the repo

| Document | Answers | Changes when |
| --- | --- | --- |
| [`setup.md`](guides/setup.md) | Run locally, environment variables, webhooks, deployment. | A command, variable or service changes. |
| [`operations.md`](guides/operations.md) | Runbook: integrity alerts, holds and how to lift one. | An alert code, the hold or an operator command changes. |
| [`sdd-tooling.md`](guides/sdd-tooling.md) | How the SDD tooling (Spec Kit, RTK, Caveman) works. | Tooling changes. |
| [`p2p-flow-validator.md`](guides/p2p-flow-validator.md) | Prompt that generates an interactive simulator of the order flow, to check the rules. | A rule or transition changes. |

## Precedence

When two sources disagree, the higher one wins:

1. Security rules (`AGENTS.md` §6)
2. `product/business-context.md`
3. `.specify/memory/constitution.md`
4. `AGENTS.md`
5. This `docs/` folder
6. `.cursor/rules/`, `CLAUDE.md` and other agent files

A conflict is a bug: fix the lower source, do not work around it.

## Spec Kit and these docs

- Each feature has a GitHub epic with sub-issues (`RD-07`). Issues track work; specs hold requirements.
- `/speckit.specify` reads `product/feature-map.md` for scope and cites `BR-xx` in requirements.
- `[NEEDS CLARIFICATION]` markers reference an `OD-xx` entry.
- `/speckit.plan` checks the Constitution gates, including principles VI and VII.
- `/speckit.analyze` reports any requirement that contradicts `product/business-context.md`.

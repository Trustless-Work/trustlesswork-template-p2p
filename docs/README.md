# Documentation

Read in this order before any non-trivial work.

| # | Document | Answers | Changes when |
| --- | --- | --- | --- |
| 1 | [`business-context.md`](business-context.md) | What a P2P is, roles, flow, states, strict rules (`BR-xx`). **Canonical.** | Product owner amends it (version bump). |
| 2 | [`domain-model.md`](domain-model.md) | Actors, entities, every action per actor (`B-*`, `S-*`, `A-*`, `P-*`), permission matrix. | A business rule or decision changes an action. |
| 3 | [`feature-map.md`](feature-map.md) | Which features exist, their order, which rules and actions each owns. | A feature is added, split or reordered. |
| 4 | [`decisions.md`](decisions.md) | Open questions (`OD-Bxx`, `OD-Txx`) and resolved ones (`RD-xx`). | `/speckit.clarify` or a `plan.md` closes a decision. |
| 5 | [`escrow-integration.md`](escrow-integration.md) | How custody runs on Trustless Work: wallets, roles, escrow config, fees, transitions, transaction handling, verification, webhooks, risks. | A custody decision changes. |
| 6 | [`trustless-work.md`](trustless-work.md) | Trustless Work v2 platform reference: roles, actions, reads, webhooks, JS SDK, fees, errors (`TW-*` facts). | Trustless Work changes (re-verify before each plan). |
| 7 | [`architecture.md`](architecture.md) | System context, sources of truth, state-change path, `src/` layout. | A plan changes structure or boundaries. |
| 8 | [`ui-style-guide.md`](ui-style-guide.md) | Design system: style principles, typography, shape, components, patterns, states. **Binding for all UI.** | A style rule, component or pattern is added. |
| 9 | [`brandbook.md`](brandbook.md) | Logo, icon, color tokens. | A color token or brand asset is added. |
| 10 | [`TEMPLATE_USAGE.md`](TEMPLATE_USAGE.md) | How the SDD tooling (Spec Kit, RTK, Caveman) works. | Tooling changes. |

## Precedence

When two sources disagree, the higher one wins:

1. Security rules (`AGENTS.md` §6)
2. `business-context.md`
3. `.specify/memory/constitution.md`
4. `AGENTS.md`
5. This `docs/` folder
6. `.cursor/rules/`, `CLAUDE.md` and other agent files

A conflict is a bug: fix the lower source, do not work around it.

## Spec Kit and these docs

- `/speckit.specify` reads `feature-map.md` for scope and cites `BR-xx` in requirements.
- `[NEEDS CLARIFICATION]` markers reference an `OD-xx` entry.
- `/speckit.plan` checks the Constitution gates, including principles VI and VII.
- `/speckit.analyze` reports any requirement that contradicts `business-context.md`.

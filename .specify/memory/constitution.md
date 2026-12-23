<!--
Sync Impact Report
- Version: 1.2.0 → 1.2.1 (PATCH: document paths follow the new docs/ folders; no principle changed)
- Previous: 1.1.1 → 1.2.0 (MINOR: Principle VII expanded for platform-held signing keys and fees on every settlement)
- Modified principles: VII. Custody Integrity (BR-02 v1.2.0 fees on any settlement; limits on platform keys;
  relay only server-built transactions)
- Added sections: none (Project Context gains domain-model.md and escrow-integration.md)
- Removed sections: none
- Templates: spec-template.md unchanged (OD-* example still valid)
- Deferred: Gate 3 test execution becomes active upon F-00 completion (Vitest confirmed in OD-T06)
-->

# Project Constitution

Every /speckit.plan and /speckit.analyze run is checked against this file.

**Project**: `trustlesswork-template-p2p` — a P2P exchange where the asset is held in
custody (Trustless Work escrow) while the buyer pays the seller directly.

## Project Context

| Source | Role |
| --- | --- |
| `docs/product/business-context.md` | Canonical P2P domain: roles, flow, states, rules `BR-01`–`BR-16`. |
| `docs/product/domain-model.md` | Actors, entities, actions per actor, permission matrix. |
| `docs/product/feature-map.md` | Feature order and rule ownership. |
| `docs/product/decisions.md` | Open (`OD-*`) and resolved (`RD-*`) decisions. |
| `docs/engineering/escrow-integration.md` | Binding custody design on Trustless Work (wallets, roles, transitions, webhooks). |
| `docs/platforms/trustless-work.md` | Trustless Work v2 platform facts (`TW-*`). |
| `docs/engineering/architecture.md` | Target structure and the single state-change path. |

## Core Principles

### I. Spec Before Code (NON-NEGOTIABLE)

No implementation without an approved spec and plan. Every change traces to a task in
`specs/<n>-<slug>/tasks.md`, which traces to a requirement in `spec.md`. Specs state
**what** and **why**; `plan.md` states **how**. Discovering new scope mid-implementation
means going back to the spec, not widening the diff.

*Rationale: unwritten intent cannot be reviewed, tested, or handed to another agent.*

### II. Simplicity First

Ship the minimum that satisfies the spec. No speculative abstractions, no
single-caller indirection, no configuration with one possible value, no error handling
for impossible errors. Complexity must be justified in `plan.md` against a concrete,
present requirement — never a hypothetical future one.

*Rationale: every unused line is permanent cost in reading, testing, and context.*

### III. Verified, Not Assumed

Done means a real command proved it. Each requirement has an observable acceptance
criterion, and each behavior change ships with a test that fails without it. Test and
lint output is read, not imagined. "Should work" is not a status.

*Rationale: agents and humans both hallucinate success; commands don't.*

### IV. Surgical Change

Touch only what the task requires. Preserve surrounding style and structure. Unrelated
bugs, dead code, and formatting drift get reported, not fixed in passing. Public
contracts (APIs, schemas, CLI flags) change only through an explicit spec requirement.

*Rationale: small diffs are reviewable; drive-by refactors hide regressions.*

### V. Secure and Reproducible by Default

Secrets never live in the repository — not in code, config, fixtures, logs, or history.
`.env.example` documents the keys; real values come from the environment. Dependencies
are pinned via committed lockfiles. Setup and verification run from a documented command
on a clean machine.

*Rationale: a leaked key and an unreproducible build are both unrecoverable failures.*

### VI. Business Rules Are Law (NON-NEGOTIABLE)

`docs/product/business-context.md` defines the domain. A spec, plan, task or line of code that
contradicts it is wrong, whatever its other merits. Every requirement touching offers,
orders, custody, payment, cancellation or disputes cites the rules it implements
(`BR-xx`, `§n`). The state table in §5 is closed: no state and no transition outside it,
in code, data or UI. Changing a rule means amending the business document first
(product-owner approval, version bump, changelog entry), never reinterpreting it in a spec.

*Rationale: the product's value is that strangers can trade safely; one bent rule breaks it.*

### VII. Custody Integrity (NON-NEGOTIABLE)

The platform never holds, uses or redirects the asset. Custody is an escrow whose
principal goes only to the buyer or the seller, and every settlement is net of the
protocol/platform fees disclosed in the order conditions (BR-02, BR-03). Release happens
only after the seller's confirmation or the arbiter's decision (BR-04); a payment notice
never triggers it (BR-05). Deposits, releases and returns are verified on-chain before
the order state changes; a client claim is never evidence. Platform-held keys sign only
payloads built by the domain for that order (system disputes, returns to the order's
seller, decided distributions to its own parties), and the server relays only
transactions it built. Every state change is persisted with its actor and time in the
same transaction as the state itself (BR-16), and the transition table is enforced on the
server in one shared domain module.

*Rationale: custody bugs move real money irreversibly (BR-06); they must be impossible, not unlikely.*

## Quality Gates

Every change must, before it is called complete:

1. Trace to a task in the active feature's `tasks.md`.
2. Pass the project's test, lint, and build commands (recorded in `AGENTS.md` §1).
3. Add or update tests covering the new behavior. TODO(TEST_RUNNER): no runner exists until
   OD-T06 closes in F-00; until then, state explicitly that this gate could not run.
4. Introduce no new secret, credential, or hardcoded environment value.
5. Carry a [Conventional Commits](https://www.conventionalcommits.org/) message.
6. Cite the `BR-xx` rules it implements and contradict none (principle VI).
7. For state changes: test every allowed transition and at least one forbidden one per
   state, plus actor permission and history recording (principle VII).
8. Leave no open decision (`OD-*`) that the feature depends on unresolved at `/speckit.plan`.

## Development Workflow

`/speckit.constitution` → `/speckit.specify` → `/speckit.clarify` → `/speckit.plan` →
`/speckit.tasks` → `/speckit.analyze` → `/speckit.implement`

One feature per branch (`<n>-<slug>`) and per `specs/` directory. `/speckit.clarify`
runs before planning whenever the spec contains `[NEEDS CLARIFICATION]`;
`/speckit.analyze` runs before implementing. Both are cheap next to reworking a
misunderstood feature.

Feature scope comes from `docs/product/feature-map.md`. Each `[NEEDS CLARIFICATION]` marker names
the `OD-*` entry it depends on; closing it updates `docs/product/decisions.md` in the same change.

## Governance

This constitution supersedes ad-hoc convention and agent defaults. Amendments require an
explicit edit here plus a version bump; principles are added or removed deliberately, not
implicitly by counterexample. Any deviation must be recorded in the feature's `plan.md`
under Complexity Tracking with its justification and the simpler alternative rejected.
Agents load this file through `AGENTS.md` and must flag — not silently work around — a
requested change that violates it.

**Version**: 1.2.1 | **Ratified**: 2026-08-04 | **Last Amended**: 2026-12-23

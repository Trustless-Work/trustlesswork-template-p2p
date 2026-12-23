# Trustless Work P2P Template

A peer-to-peer exchange template: two people trade directly. The seller's asset is held in
a [Trustless Work](https://docs.trustlesswork.com) escrow on Stellar while the buyer pays the
seller off-platform. The platform connects the parties and enforces the rules; it never buys,
sells or touches the payment.

> **Status:** foundation. Branding, sign-in and sign-up screens exist; the P2P flow is
> specified in `docs/` and built feature by feature (see [`docs/feature-map.md`](docs/feature-map.md)).

## How it works

1. A party publishes an **offer** (price, limits, payment methods, time window).
2. The other party accepts it: an **order** is created with fixed conditions.
3. The seller deposits the asset into **custody** (escrow); the platform verifies it on-chain.
4. The buyer pays the seller directly and marks the order as paid.
5. The seller confirms the payment arrived; the asset is **released** to the buyer.

Disputes go to an arbiter, who releases to the buyer or returns to the seller. The full,
canonical rules are in [`docs/business-context.md`](docs/business-context.md).

## Stack

TypeScript · Next.js 16 (App Router) · React 19 · Tailwind CSS v4 · shadcn/ui (Base UI) ·
next-themes · Hugeicons · pnpm. Custody: Trustless Work API v2 (Stellar Testnet).

## Getting started

```bash
pnpm install
pnpm dev          # http://localhost:3000
```

| Command | Purpose |
| --- | --- |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm build` | Production build |
| `pnpm format` | Prettier |

Environment variables: copy `.env.example` to `.env` (never commit `.env`).

## Documentation

Start at [`docs/README.md`](docs/README.md). Key documents:

- [Business context](docs/business-context.md): roles, flow, states, rules (canonical)
- [Domain model](docs/domain-model.md): actors, entities and every action per actor
- [Feature map](docs/feature-map.md): build order and rule ownership
- [Decisions](docs/decisions.md): open questions and resolved decisions
- [Escrow integration](docs/escrow-integration.md): how custody runs on Trustless Work
- [Trustless Work v2 reference](docs/trustless-work.md): roles, actions, webhooks, JS SDK
- [Architecture](docs/architecture.md): system context and `src/` layout
- [UI style guide](docs/ui-style-guide.md): design system (style, type, shape, components, states)
- [Brandbook](docs/brandbook.md): logo and color

## Spec-Driven Development

This repo follows [GitHub Spec Kit](https://github.com/github/spec-kit). [`AGENTS.md`](AGENTS.md)
is the contract every coding agent follows; [`.specify/memory/constitution.md`](.specify/memory/constitution.md)
holds the principles every plan is checked against.

```bash
./scripts/setup.sh    # installs uv, specify-cli, RTK and Caveman (idempotent)
```

```
/speckit.specify → /speckit.clarify → /speckit.plan → /speckit.tasks → /speckit.analyze → /speckit.implement
```

Each feature gets its own branch and `specs/<n>-<slug>/` directory. Tooling guide:
[`docs/TEMPLATE_USAGE.md`](docs/TEMPLATE_USAGE.md).

# Trustless Work P2P Template

An open template for a peer-to-peer exchange: two people trade directly, and an escrow
protects the deal. The seller's USDC waits in a
[Trustless Work](https://www.trustlesswork.com) escrow on Stellar while the buyer pays the
seller off-platform. The platform enforces the rules and never touches the payment.

People sign in with Google, GitHub or email, and get a self-custodial Stellar wallet from
[Cavos](https://cavos.xyz). No extension, no seed phrase.

> [!WARNING]
> **Work in progress, Stellar Testnet only.** Trustless Work v2 is in beta and unaudited. Do
> not use this with real money. Today the repository has the design system, the sign-in screens
> and the full specification; the P2P flow is being built feature by feature.

## How a trade works

1. Someone publishes an **offer** to buy or sell USDC.
2. Another person accepts it. The conditions are now fixed.
3. The seller **deposits** the USDC in the escrow. The app verifies it on-chain.
4. The buyer pays the seller directly and marks the order as paid.
5. The seller checks their account and confirms. The escrow **releases** the USDC to the buyer.

If they disagree, an arbiter reviews the evidence and decides. The complete rules are in
[`docs/product/business-context.md`](docs/product/business-context.md).

## Quick start

Needs Node.js 22.18 or newer and pnpm 11.

```bash
git clone https://github.com/Trustless-Work/trustlesswork-template-p2p.git
cd trustlesswork-template-p2p
pnpm install
pnpm dev
```

Open <http://localhost:3000>. This runs what exists today and needs no accounts or keys.

The full setup (database, Cavos, Trustless Work, webhooks), every environment variable and
the deployment steps are in **[`docs/guides/setup.md`](docs/guides/setup.md)**. It marks which feature
enables each part.

## Built with

| Part | Technology |
| --- | --- |
| App | Next.js 16, React 19, TypeScript, Tailwind CSS v4, shadcn/ui |
| Escrow | [Trustless Work](https://docs.trustlesswork.com) API v2 on Stellar |
| Login and wallets | [Cavos](https://docs.cavos.xyz) |
| Data (planned) | PostgreSQL with Prisma, any S3-compatible storage |

You can host it anywhere that runs Next.js. Only Trustless Work and Cavos are fixed.

## Documentation

| To understand | Read |
| --- | --- |
| How to run and deploy it | [Setup](docs/guides/setup.md) |
| What the user sees | [App flow](docs/product/app-flow.md) |
| The rules of a trade | [Business context](docs/product/business-context.md) |
| How the escrow works | [Escrow integration](docs/engineering/escrow-integration.md) |
| How sign-in works | [Identity and wallet](docs/engineering/identity-and-wallet.md) |
| The database | [Data model](docs/engineering/data-model.md) |
| Receipts and files | [Evidence](docs/engineering/evidence.md) |
| What is built and in what order | [Feature map](docs/product/feature-map.md) |
| Everything else | [Documentation index](docs/README.md) |

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Development server |
| `pnpm build` / `pnpm start` | Production build and server |
| `pnpm lint` / `pnpm typecheck` | Code checks |
| `pnpm format` | Prettier |

## Contributing

Work is tracked in [GitHub issues](https://github.com/Trustless-Work/trustlesswork-template-p2p/issues):
one epic per feature, with sub-issues. The project follows
[Spec Kit](https://github.com/github/spec-kit): every feature is specified before it is coded.
Start with [`AGENTS.md`](AGENTS.md), the contract for people and coding agents, and the
[tooling guide](docs/guides/sdd-tooling.md).

```bash
./scripts/setup.sh    # optional: installs the Spec Kit tooling
```

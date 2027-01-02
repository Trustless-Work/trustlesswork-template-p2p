# Trustless Work P2P Template

A ready-to-adapt template for a **peer-to-peer exchange where neither side has to trust the
other**. Two people trade directly. The seller's digital dollars (USDC) wait in a neutral
escrow while the buyer pays the seller by bank transfer or any other method they agree on.

The escrow runs on [Trustless Work](https://www.trustlesswork.com), on the Stellar network.
Sign-in and wallets come from [Cavos](https://cavos.xyz).

> [!WARNING]
> **Work in progress, test network only.** Do not use it with real money: Trustless Work v2 is
> in beta and has not been audited. See [what works today](#what-works-today).

**Contents:** [The business](#the-business) · [What works today](#what-works-today) ·
[Run it locally](#run-it-locally) · [Environment variables](#environment-variables) ·
[Daily development](#daily-development) · [How it is built](#how-it-is-built) ·
[Deploy](#deploy) · [Problems](#problems) · [Contributing](#contributing)

---

## The business

### The problem

When two strangers trade digital dollars for local money, someone has to go first. If the
buyer pays first, the seller can disappear. If the seller sends first, the buyer can.

### The solution

The seller's USDC is locked in an **escrow**: a contract on the blockchain that holds the
money until it goes to the buyer or back to the seller. The buyer pays only after the deposit is
verified, and the seller releases only after seeing the payment in their account.

The platform connects both people and enforces the rules. It never buys, never sells, and
**never receives the buyer's payment**.

### Who takes part

| Role | What they do |
| --- | --- |
| **Seller** | Deposits USDC in the escrow and confirms that the payment arrived. |
| **Buyer** | Pays the seller directly and receives the USDC. |
| **Platform** (you) | Publishes offers, tracks each order, enforces the rules and can charge a fee. |
| **Arbiter** | Decides when buyer and seller disagree. Never a party to that order. |

### How a trade works

```mermaid
sequenceDiagram
    actor S as Seller
    participant E as Escrow
    actor B as Buyer
    Note over S,B: 1. One publishes an offer, the other accepts. Conditions are now fixed.
    S->>E: 2. Deposits the USDC
    Note over E: The platform verifies the deposit
    B->>S: 3. Pays directly, outside the platform
    B-->>S: 4. Marks the order as paid
    Note over S: 5. Checks their own account
    S->>E: 6. Confirms and releases
    E->>B: 7. The USDC arrives
```

### When something goes wrong

| Situation | Result |
| --- | --- |
| The seller never deposits | The order is cancelled when the time limit ends. |
| The buyer never marks the payment | The order is cancelled and the USDC returns to the seller. |
| The buyer says they paid, but the seller does not confirm in time | It becomes a dispute. Nothing is released or cancelled automatically. |
| Buyer and seller disagree | The USDC stays locked. An arbiter reviews the evidence and sends it to the buyer or back to the seller. |

### Rules that never bend

- The buyer must not pay before the USDC is in the escrow.
- Saying "I paid" is not proof of payment and never releases the money.
- Only the seller's confirmation or the arbiter's decision releases the USDC to the buyer.
- A release cannot be undone.
- The conditions of an order never change after it is accepted.
- Every change records who made it and when.

### How the platform earns

You set a fee in percent. Trustless Work charges 0.3 %. Both are shown before anyone accepts,
and are deducted when the money leaves the escrow, including when it returns to the seller.

> **Example:** a 100 USDC order with a 1 % platform fee. Trustless Work receives 0.30, the
> platform 1.00 and the buyer 98.70 USDC.

**Not in the first version:** identity verification (KYC), user ratings, email or push
notifications, and real money.

The complete rules are in [Business context](docs/product/business-context.md), and every
screen is described in [App flow](docs/product/app-flow.md).

---

## What works today

| Part | Status |
| --- | --- |
| Local environment with Docker: app, database and file storage | ✅ Works |
| Landing page, light and dark theme | ✅ Works |
| Sign-in with Google, GitHub or an email code, and a Stellar wallet for each person | ✅ Works with your own Cavos App ID |
| Preparing the wallet on the test network: XLM, USDC, passkey | ✅ Works |
| Profile: name, wallet, and encrypted accounts where sellers are paid | ✅ Works |
| Offers: publish, find with filters, and withdraw | ✅ Works |
| Orders: accept an offer with fixed conditions, order list, and a room with the status, the time left and the history | ✅ Works |
| Escrow deposit: the seller creates and funds the order's Trustless Work escrow with two approvals, the platform checks it, and the order page shows the escrow | 🧪 Built on testnet. The full run with two real Cavos accounts is still to do |
| App sections: dashboard, disputes | ✅ Navigation only: each one says that it is not built yet |
| Database: tables, history that cannot be edited, audit log, encryption of personal data | ✅ Ready. Sign-in, the profile, offers and orders already use it |
| Business rules and technical plan | ✅ Written in [`docs/`](docs/README.md) |
| Paying and releasing the escrow: "I have paid" with an optional receipt, the seller's release, the result with fees | 🧪 Built on testnet. The full run with two real Cavos accounts is still to do |
| Order chat and evidence files | 🧪 Built |
| Cancellations and time limits: cancel before the deposit or, for the buyer, in custody with a declaration; the USDC returned to the seller; deposit, payment and confirmation time limits run by the scheduler with no page open; a 24-hour buyer pause after three cancellations | 🧪 Built on testnet, with test wallets in the browser. The full run with two real Cavos accounts is still to do |
| Disputes decided by the arbiter, dashboard | 🚧 Not built yet |

The build order is in the [feature map](docs/product/feature-map.md), and progress is in
the [issues](https://github.com/Trustless-Work/trustlesswork-template-p2p/issues).

---

## Run it locally

You only need [Git](https://git-scm.com) and [Docker](https://docs.docker.com/get-started/get-docker/)
with Docker Compose (included in Docker Desktop). **Docker must be running.** You do not need to
install Node.js or a database, and you do not need any account or key to start it. Only signing in
needs a free Cavos app: [how to create it](docs/guides/setup.md#cavos-dashboard).

**1. Get the code**

```bash
git clone https://github.com/Trustless-Work/trustlesswork-template-p2p.git
cd trustlesswork-template-p2p
```

**2. Create your environment file**

```bash
sed "s|^DATA_ENCRYPTION_KEY=.*|DATA_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env.example > .env
```

It copies `.env.example` and fills in `DATA_ENCRYPTION_KEY` with a new key. The rest already works
locally. Run it only once: it replaces `.env`, and data saved with the previous key cannot be read.
On Windows, use Git Bash.

**3. Start everything**

```bash
docker compose up
```

The first time takes a few minutes because it downloads everything. It is ready when you see
`✓ Ready`.

**4. Create the database tables**, in another terminal

```bash
docker compose exec app pnpm db:migrate
```

**5. Open <http://localhost:3000>**

To stop, press `Ctrl + C`. Your data is kept for the next time.

### What is running

| Service | What it is | Address on your computer |
| --- | --- | --- |
| `app` | The Next.js app. It reloads when you save a file. | <http://localhost:3000> |
| `db` | PostgreSQL 17 | `localhost:5432`, user, password and database: `p2p` |
| `storage` | File storage compatible with S3, for receipts | <http://localhost:9090>, bucket `p2p-evidence` |

These services accept connections from your computer only. The setup is in
[`compose.yaml`](compose.yaml).

---

## Environment variables

They live in `.env`, which Git ignores. **Never commit it and never paste a secret in an
issue.** Today the app reads the ones of the app, the database, Cavos, the escrow asset, the arbiter and the platform wallets.
If a required one is missing or invalid, the app stops and names it.

These are the values **you** have to fill in. The first one is needed to start, the second to sign in:

| Variable | Secret | How to get it | Needed for |
| --- | --- | --- | --- |
| `DATA_ENCRYPTION_KEY` | **Yes** | Run `openssl rand -base64 32`. If you lose it, saved payment details cannot be read. | **Now** |
| `NEXT_PUBLIC_CAVOS_APP_ID` | No | Create an app at [cavos.xyz](https://cavos.xyz) and copy its App ID. Then follow the [dashboard steps](docs/guides/setup.md#cavos-dashboard) | **Sign-in** |
| `TRUSTLESS_WORK_API_KEY` | **Yes** | [Backoffice](https://backoffice.trustlesswork.com) → **API Keys**. It is shown once. | Escrow |
| `PLATFORM_WALLET_SECRET_KEY` | **Yes** | Printed by `pnpm wallets:create`. All escrow values go together, or none | Escrow |
| `SETTLEMENT_RESOLVER_SECRET_KEY` | **Yes** | Same command | Escrow |
| `ESCROW_ADMIN_ADDRESS` | No | Same command | Escrow |
| `ARBITER_WALLET_ADDRESS` | No | Wallet address of the person who resolves disputes, from the account menu | Disputes section |
| `CRON_SECRET` | **Yes** | Run `openssl rand -hex 32` | Time limits |
| `TRUSTLESS_WORK_WEBHOOK_SECRET` | **Yes** | Shown once when you add a webhook in the Backoffice. Optional locally. | Webhooks |

These already have a value that works locally:

| Variable | Local value | Change it when |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | You deploy |
| `NEXT_PUBLIC_STELLAR_NETWORK` | `testnet` | Never: it is the only network supported |
| `DATABASE_URL` | The `db` service | You deploy |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | The `storage` service | You deploy |
| `NEXT_PUBLIC_CAVOS_APP_SALT` | `my-p2p` | Before your first user, **never after**: they would get new, empty wallets |
| `NEXT_PUBLIC_CAVOS_ENVIRONMENT` | `production` | You use the ID of another environment of the Cavos dashboard |
| `ESCROW_ASSET_CODE`, `ESCROW_ASSET_ISSUER` | USDC on the test network | Never in this version |
| `PLATFORM_FEE_PERCENT` | `1` | You want a different fee |
| `TRUSTLESS_WORK_API_URL` | `https://beta.api.trustlesswork.com` | Trustless Work changes it |

- Variables that start with `NEXT_PUBLIC_` are visible in the browser. Never put a secret there.
- Inside Docker, `compose.yaml` replaces `DATABASE_URL` and `S3_ENDPOINT`, because containers
  reach each other by name and not through `localhost`. You do not have to do anything.

The dashboard settings for Cavos and Trustless Work, the webhooks and your first test trade are
explained step by step in the [setup guide](docs/guides/setup.md).

---

## Daily development

| I want to | Command |
| --- | --- |
| Start in the background | `docker compose up -d` |
| See the app logs | `docker compose logs -f app` |
| Stop, keeping the data | `docker compose down` |
| Stop and **delete the local database and files** | `docker compose down -v` |
| Check the code before a commit | `docker compose exec app pnpm lint`, then the same with `pnpm typecheck`, `pnpm test` and `pnpm test:db` |
| Check the external links of the landing page | `docker compose exec app pnpm test:links` |
| Format the code | `docker compose exec app pnpm format` |
| Add a package | `docker compose exec app pnpm add <package>` |
| Install packages after a `git pull` | `docker compose restart app` |
| Apply new migrations, or create one after editing `prisma/schema.prisma` | `docker compose exec app pnpm db:migrate` |
| Open the database | `docker compose exec db psql -U p2p` |

<details>
<summary><strong>Run the app without Docker</strong> (services still in Docker)</summary>

Needs Node.js 22.18 or newer and pnpm 11.

```bash
docker compose stop app             # frees port 3000
docker compose up -d db storage
pnpm install
pnpm dev
```

The addresses in `.env` already point to `localhost`, so nothing else changes.

</details>

---

## How it is built

| Part | Technology |
| --- | --- |
| App | Next.js 16, React 19, TypeScript, Tailwind CSS v4, shadcn/ui |
| Escrow | [Trustless Work](https://docs.trustlesswork.com) API v2 on Stellar (planned) |
| Sign-in and wallets | [Cavos](https://docs.cavos.xyz) with Google, GitHub or email (planned) |
| Database | PostgreSQL 17, with Prisma 7 |
| Files | Any S3-compatible storage (planned) |

```mermaid
flowchart LR
  U["Browser"] --> A["Next.js app and API"]
  U --> C["Cavos: sign-in and wallet"]
  A --> D[("PostgreSQL")]
  A --> F[("File storage")]
  A --> T["Trustless Work API"]
  T --> S["Stellar: holds the USDC"]
  T -. webhooks .-> A
```

- **Users sign with their own wallet.** The server prepares each escrow action, and the buyer or
  the seller signs it.
- **The blockchain decides where the money is.** The database keeps the order, its history and
  the escrow's contract ID. Escrow details are always read from Trustless Work.
- **Secrets stay on the server.** The browser never sees the Trustless Work key.

### Folders

```
src/app/          Pages and routes
src/features/     One folder per product area
src/domain/       Trade rules and vocabulary
src/types/        Shared types
src/components/   UI components (components/ui comes from shadcn/ui)
src/providers/    App-wide React providers
src/lib/          Environment, database, request wrapper, encryption and utilities
prisma/           Database schema and migrations
docs/             Business rules, architecture, design system and guides
specs/            One specification per feature
```

The complete target structure is in
[Architecture](docs/engineering/architecture.md).

### Documentation

| To understand | Read |
| --- | --- |
| The rules of a trade | [Business context](docs/product/business-context.md) |
| What the user sees | [App flow](docs/product/app-flow.md) |
| What is built and in what order | [Feature map](docs/product/feature-map.md) |
| How the escrow works | [Escrow integration](docs/engineering/escrow-integration.md) |
| How sign-in works | [Identity and wallet](docs/engineering/identity-and-wallet.md) |
| The database | [Data model](docs/engineering/data-model.md) |
| Accounts, webhooks and deployment | [Setup guide](docs/guides/setup.md) |
| Everything else | [Documentation index](docs/README.md) |

---

## Deploy

The Docker files in this repository are for **local development only**. In production the app is a
standard Next.js server: any host that runs `pnpm build` and `pnpm start` works. The complete
version also needs PostgreSQL, private S3-compatible storage and a scheduler that calls one URL
every minute. Only Trustless Work and Cavos are fixed; choose the rest.

Follow the [deployment steps](docs/guides/setup.md#7-deploy).

---

## Problems

| What you see | What to do |
| --- | --- |
| `Cannot connect to the Docker daemon` | Open Docker Desktop, wait until it starts and try again. |
| `port is already allocated` or `address already in use` | Another program uses port 3000, 5432 or 9090. Stop it and run `docker compose up` again. |
| `Invalid environment variables` | A value is missing or wrong in `.env`; the message names it. Compare with `.env.example`. |
| `Module not found` after a `git pull` | `docker compose restart app` |
| `ERR_PNPM_OUTDATED_LOCKFILE` | `package.json` changed without its lockfile. Run `docker compose run --rm app pnpm install --no-frozen-lockfile`. |
| You want to start from zero | `docker compose down -v`, then `docker compose up --build`. This deletes the local data. |

Problems with sign-in, wallets or the escrow are in the
[setup guide](docs/guides/setup.md#8-problems).

---

## Contributing

1. Pick an [issue](https://github.com/Trustless-Work/trustlesswork-template-p2p/issues). There is one
   epic per feature, with its tasks inside.
2. Read [`AGENTS.md`](AGENTS.md), the rules for people and coding agents. Every feature is
   specified before it is coded, with [Spec Kit](https://github.com/github/spec-kit).
3. Create a branch, make the change, and run the lint and type checks.
4. Open a pull request to `develop`.

The [tooling guide](docs/guides/sdd-tooling.md) explains the specification commands.
`./scripts/setup.sh` installs them and is optional.

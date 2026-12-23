<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# AGENTS.md — Canonical Agent Contract

Single source of truth for **every** coding agent in this repo (Claude Code, Cursor,
Copilot, Codex, Gemini…). Agent-specific files (`CLAUDE.md`, `.cursor/rules/`) import or
restate this file — they never contradict it. Keep this file ≤ ~120 lines; detail lives in `docs/`.

## 1. Project & Domain

- **Name:** `trustlesswork-template-p2p` — P2P exchange template where the seller's asset sits
  in a Trustless Work escrow (Stellar) while the buyer pays the seller off-platform.
- **Stack:** TypeScript, Next.js 16 (App Router), React 19, Tailwind CSS v4, shadcn/ui (Base UI),
  next-themes, Hugeicons, Vitest, TanStack Query, Zod, React Hook Form,
  PostgreSQL + Prisma 7, `pnpm`. Cavos embedded wallets, Stellar SDK. Planned: Trustless Work v2 (F-04).
- **Commands:** `docker compose up` (app, db, storage) or `pnpm dev` · **Test:** `pnpm test`, `pnpm test:watch`, `pnpm test:db` (needs PostgreSQL), `pnpm test:links` (needs network) · **Database:** `pnpm db:migrate` · `pnpm lint` · `pnpm typecheck` · `pnpm build` · `pnpm format`
- **Domain (canonical):** [`docs/product/business-context.md`](docs/product/business-context.md) — contradicting any
  `BR-xx` rule is wrong; the §5 state table is closed. Scope & order: [`docs/product/feature-map.md`](docs/product/feature-map.md).
  Open questions: [`docs/product/decisions.md`](docs/product/decisions.md) — never guess an `OD-*`; mark
  `[NEEDS CLARIFICATION: OD-xx]` and ask. Index & precedence: [`docs/README.md`](docs/README.md).
- **Actions & custody:** who may do what — [`docs/product/domain-model.md`](docs/product/domain-model.md); escrow
  roles, signers, webhooks — [`docs/engineering/escrow-integration.md`](docs/engineering/escrow-integration.md); Trustless
  Work v2 facts — [`docs/platforms/trustless-work.md`](docs/platforms/trustless-work.md). TW API key is server-only.
- **App:** screens — [`docs/product/app-flow.md`](docs/product/app-flow.md); sign-in and wallet —
  [`docs/engineering/identity-and-wallet.md`](docs/engineering/identity-and-wallet.md), [`docs/platforms/cavos.md`](docs/platforms/cavos.md); schema and
  traceability — [`docs/engineering/data-model.md`](docs/engineering/data-model.md); files — [`docs/engineering/evidence.md`](docs/engineering/evidence.md);
  setup, env and deploy — [`docs/guides/setup.md`](docs/guides/setup.md).
- **Design system (strict):** every UI follows [`docs/design/ui-style-guide.md`](docs/design/ui-style-guide.md)
  (style, type, shape, components, states) and [`docs/design/brandbook.md`](docs/design/brandbook.md) (logo, color).
  Nothing outside them is invented; they beat any skill or default. Rule: `.cursor/rules/DESIGN_SYSTEM.mdc`.

## 2. Workflow — Spec-Driven Development (non-negotiable)

Never jump straight to code. Follow [GitHub Spec Kit](https://github.com/github/spec-kit):
`/speckit.constitution` → `/speckit.specify` → `/speckit.clarify` → `/speckit.plan` →
`/speckit.tasks` → `/speckit.analyze` → `/speckit.implement` (`/speckit.converge` for existing code).

- One feature = one branch (`<n>-<slug>`) = one `specs/<n>-<slug>/` directory.
- `spec.md` states **what and why**, never *how*; implementation detail lives in `plan.md`.
- Any `[NEEDS CLARIFICATION]` marker blocks `/speckit.plan`. Scope changes go back to `spec.md`.

## 3. Behavior — Karpathy principles

1. **Think Before Coding** — don't assume, don't hide confusion, surface tradeoffs.
2. **Simplicity First** — minimum code that solves the problem, nothing speculative.
3. **Surgical Changes** — touch only what you must, clean up only your own mess.
4. **Goal-Driven Execution** — define success criteria, loop until verified.

Expanded in [CLAUDE.md](CLAUDE.md) and [.cursor/rules/karpathy.mdc](.cursor/rules/karpathy.mdc).

## 4. Verification (definition of done)

- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db` and `pnpm build` and read the output. CI runs the same.
- New behavior ships with a test that fails without the change.
- If verification is impossible, say so explicitly instead of implying success.

## 5. Token discipline

- **Shell → [RTK](https://github.com/rtk-ai/rtk)** when available: `rtk ls`, `rtk read`, `rtk grep`,
  `rtk find`, `rtk git status`, `rtk git diff`, `rtk test`, `rtk lint`, `rtk err`.
- **Prose → [Caveman](https://github.com/JuliusBrussee/caveman) `full`:** dense, telegraphic, no filler.
- Read the narrowest slice of a file that answers the question.

## 6. Security

- **Never** hardcode, commit, print or log secrets (`API keys`, tokens, private keys, `.env`).
- `.env.example` holds key names + dummy values; `.env*` is gitignored; secrets load at runtime.
- Never disable auth, TLS verification, or security checks "to make it work".

## 7. Git

- [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): subject`, imperative, ≤72 chars.
- Never commit, push, or open a PR unless asked. Never force-push shared branches.

## 8. Extra skills

Install from <https://github.com/VoltAgent/awesome-agent-skills> **only** when a task genuinely needs
it; unused skills are pure context tax. Record additions in §9.

## 9. Repo map

Target layout and dependency rules: [`docs/engineering/architecture.md`](docs/engineering/architecture.md) §4–§5.

```
src/app/                      Routes (App Router) and globals.css
src/features/                 Vertical slices, one per domain
src/domain/ src/types/        P2P vocabulary and rules; shared primitives
src/components/               ui/ = shadcn, shared/ = app-wide components
src/lib/ src/providers/       env, db, auth (session), api (request wrapper), logger, encryption, http; cross-feature providers
prisma/                       Database schema and migrations
.github/workflows/            CI: lint, typecheck, test, test:db, build; weekly external links
public/                       Static assets (logos, icon)
docs/                         product/ engineering/ platforms/ design/ guides/ (index: docs/README.md)
specs/ .specify/              Per-feature specs + Spec Kit constitution/templates/scripts
.claude/ .cursor/ .agents/    Agent skills, commands, and project rules
compose.yaml Dockerfile.dev   Local development with Docker (not for production)
scripts/                      setup.sh / setup.ps1 — idempotent toolchain bootstrap
AGENTS.md  CLAUDE.md          Canonical contract + Claude Code entry point
```

Extra skills installed: `.agents/skills/` (pending §8 audit).

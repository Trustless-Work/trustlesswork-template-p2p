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
Cline, Copilot, Codex, Gemini…). Agent-specific files (`CLAUDE.md`,
`.cursor/rules/`, `.clinerules/`) import or restate this file — they never contradict it.

> Keep this file short. If it grows past ~120 lines, move detail into `docs/`.

## 1. Project

- **Name:** `trustlesswork-template-p2p`
- **Purpose:** P2P application template built on Trustless Work escrows.
- **Stack:** TypeScript, Next.js 16 (App Router), React 19, Tailwind CSS v4,
  shadcn/ui (Base UI), next-themes, Hugeicons. Package manager: `pnpm`.
- **Run:** `pnpm dev` · **Test:** none configured yet · **Lint:** `pnpm lint` ·
  **Typecheck:** `pnpm typecheck` · **Build:** `pnpm build` · **Format:** `pnpm format`

## 2. Workflow — Spec-Driven Development (non-negotiable)

Never jump straight to code. Follow [GitHub Spec Kit](https://github.com/github/spec-kit):

```
constitution → specify → [clarify] → plan → tasks → [analyze] → implement
```

| Step                    | Command                  | Output                              |
| ----------------------- | ------------------------ | ----------------------------------- |
| Principles (once)       | `/speckit.constitution`  | `.specify/memory/constitution.md`   |
| What & why              | `/speckit.specify`       | `specs/<n>-<slug>/spec.md`          |
| De-risk ambiguity       | `/speckit.clarify`       | updated `spec.md`                   |
| How                     | `/speckit.plan`          | `plan.md`, `research.md`, contracts |
| Break down              | `/speckit.tasks`         | `tasks.md`                          |
| Consistency check       | `/speckit.analyze`       | report (no writes)                  |
| Build                   | `/speckit.implement`     | code + tests                        |
| Adopt existing codebase | `/speckit.converge`      | gap tasks appended                  |

Rules:

- One feature = one branch = one `specs/<n>-<slug>/` directory.
- The spec describes **what and why**, never *how*. Implementation detail lives in `plan.md`.
- Any `[NEEDS CLARIFICATION]` marker blocks `/speckit.plan`. Resolve it first.
- Scope changes go back to the spec — do not silently widen the work.

## 3. Behavior — Karpathy principles

1. **Think Before Coding** — don't assume, don't hide confusion, surface tradeoffs.
2. **Simplicity First** — minimum code that solves the problem, nothing speculative.
3. **Surgical Changes** — touch only what you must, clean up only your own mess.
4. **Goal-Driven Execution** — define success criteria, loop until verified.

Expanded in [CLAUDE.md](CLAUDE.md) and [.cursor/rules/karpathy.mdc](.cursor/rules/karpathy.mdc).

## 4. Verification (definition of done)

A task is done only when a **real command** proves it — never "should work".

- Run `pnpm lint`, `pnpm typecheck` and `pnpm build` (plus tests once a runner exists)
  and paste the actual result.
- New behavior ships with a test that fails without the change.
- If verification is impossible, say so explicitly instead of implying success.

## 5. Token discipline

- **Shell output → use [RTK](https://github.com/rtk-ai/rtk)** whenever an equivalent exists:
  `rtk ls`, `rtk read`, `rtk grep`, `rtk find`, `rtk git status`, `rtk git diff`,
  `rtk test`, `rtk lint`, `rtk err`. 60–90% fewer tokens, same information.
- **Prose → [Caveman](https://github.com/JuliusBrussee/caveman) `full` by default.** Dense,
  telegraphic answers. No preamble, no recap, no "great question".
- Read the narrowest slice of a file that answers the question; avoid whole-file dumps.

## 6. Security

- **Never** hardcode or commit secrets: API keys, tokens, passwords, private keys, `.env`.
- `.env.example` is committed (keys only, dummy values). `.env*` is gitignored.
- Secrets come from the environment or a secret manager at runtime.
- Never print, log, or echo a secret's value — not even truncated.
- Never disable auth, TLS verification, or security checks "to make it work".

## 7. Git

- [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): subject`
  (`feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`, `build`, `ci`).
  Imperative mood, ≤72 chars, `!` or `BREAKING CHANGE:` for breaks.
- Branch per feature: `<n>-<slug>` (created by `/speckit.specify`).
- Never commit, push, or open a PR unless asked. Never force-push shared branches.

## 8. Extra skills

Only when a task genuinely needs a specialized capability, pick from the curated
collection at <https://github.com/VoltAgent/awesome-agent-skills> and install **only**
what is needed. Unused skills are pure context tax. Record every addition in §9.

## 9. Repo map

```
app/             Next.js App Router (routes, layout, globals.css)
components/      React components; components/ui/ = shadcn/ui
lib/             Shared utilities
hooks/           React hooks
public/          Static assets
.specify/        Spec Kit: constitution, templates, scripts, workflows
.claude/         Claude Code: speckit skills + /speckit.* command aliases
.cursor/         Cursor rules (Karpathy + SDD workflow) + speckit skills
.clinerules/     Cline rules + speckit workflows
specs/           One directory per feature (created by /speckit.specify)
scripts/         setup.sh / setup.ps1 — idempotent toolchain bootstrap
docs/            Extended documentation (TEMPLATE_USAGE.md)
AGENTS.md        This file — canonical contract
CLAUDE.md        Claude Code entry point (imports this file)
```

Extra skills installed: none.

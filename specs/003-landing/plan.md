# Implementation Plan: Landing and Get Started (F-08)

**Branch**: `003-landing` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/003-landing/spec.md`

## Summary

Replace the placeholder at `/` with a static page made of server components. Text and links are data in two typed
files. The only client component is the copy button. Add metadata, preview image, sitemap, robots and link checks.
Tracks epic #16 and sub-issues #17–#19.

## Technical Context

**Language/Version**: TypeScript 5 (strict), Node.js ≥ 22.18

**Primary Dependencies**: none new

**Storage**: N/A

**Testing**: Vitest with Testing Library; `pnpm test:links` for external links

**Target Platform**: browsers, from 360 px

**Project Type**: Next.js web application

**Performance Goals**: Lighthouse accessibility and SEO ≥ 95 on mobile

**Constraints**: static; no wallet, query or toast provider; tokens of the style guide only

**Scale/Scope**: one page, 3 sub-issues

No `NEEDS CLARIFICATION`. Facts are in [research.md](research.md).

## Constitution Check

| Principle | Status |
| --- | --- |
| I. Spec before code | Pass |
| II. Simplicity | Pass: no new dependency, no content system, no generic section builder |
| III. Verified | Pass: each behavior has a test, checked to fail without it |
| IV. Surgical | Pass: outside the landing, only metadata of two layouts and docs |
| V. Secure and reproducible | Pass: no secret; the key is created on the reader's computer |
| VI. Business rules | Pass: text follows business-context; nothing unbuilt is shown as working |
| VII. Custody integrity | Not applicable: no escrow code |

Re-checked after design: no violations.

## Project Structure

```text
specs/003-landing/  spec.md  plan.md  research.md  quickstart.md  tasks.md  checklists/requirements.md
src/app/
├── page.tsx  layout.tsx  (wallet)/layout.tsx   # metadata
├── opengraph-image.png  opengraph-image.alt.txt
└── robots.ts  sitemap.ts
src/components/ui/card.tsx                      # pending item of the style guide §11
src/features/landing/
├── links.ts                                    # every link of the page
├── content.ts                                  # commands, steps and texts that repeat
├── ui/                                         # section, external link, command block, copy button
└── views/landing-view.tsx
vitest.links.config.ts  .github/workflows/links.yml
```

No data model and no contracts: the page stores nothing and exposes no interface.

**Structure Decision**: a vertical slice (`docs/engineering/architecture.md` §4); the route only composes it.

## Complexity Tracking

No constitution violations.

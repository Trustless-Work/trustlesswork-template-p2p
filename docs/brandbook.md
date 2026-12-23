# Brandbook

Visual rules for every UI surface. `DESIGN_SYSTEM.mdc` makes this file binding: anything
not defined here MUST NOT be invented in code. To add a token or pattern, add it here first.

Tokens live in `app/globals.css` (moves to `src/app/globals.css` in F-00). Code uses the
Tailwind token classes (`bg-primary`, `text-muted-foreground`, `rounded-lg`), never raw
color values.

## 1. Logo and icon

| Asset | File | Use |
| --- | --- | --- |
| Logo for light theme | `public/logo-dark.png` | Dark mark on light backgrounds. |
| Logo for dark theme | `public/logo-light.png` | Light mark on dark backgrounds. |
| App icon | `public/icon.png` | Browser tab icon (`metadata.icons`). |

- Always render the logo through the `Logo` component, which switches by theme with CSS.
- Default height `h-10`; auth screens use `h-20`. Width is always `w-auto`.
- Do not recolor, crop, stretch or place the logo on a busy background.

## 2. Color

**Primary:** `#006EE6` = `oklch(0.559 0.201 257.276)`, same in light and dark themes.
`--primary-foreground` is `oklch(0.985 0 0)`.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `primary` | `#006EE6` | `#006EE6` | Main action per view, links, focus accents. |
| `secondary` | zinc 100 | zinc 800 | Secondary actions. |
| `muted` / `muted-foreground` | neutral | neutral | Supporting text, disabled surfaces. |
| `accent` | neutral | neutral | Hover and selected surfaces. |
| `destructive` | red | red | Irreversible or dangerous actions only. |
| `border`, `input`, `ring` | neutral | translucent white | Lines, inputs, focus rings. |
| `chart-1` … `chart-5` | blue scale, light to dark | same | Data visualization only. |

- One `primary` action per view. Everything else uses `outline`, `secondary` or `ghost`.
- No gradients, glows or decorative color outside these tokens.
- Order status colors are **not defined yet** (OD-T09). Do not improvise them.

## 3. Typography

| Role | Font | Token |
| --- | --- | --- |
| Headings | Space Grotesk | `font-heading` (`--font-heading`) |
| Body and UI | Public Sans | `font-sans` (`--font-sans`, default) |
| Code, addresses, amounts in tables | Geist Mono | `font-mono` (`--font-mono`) |

Fonts load through `next/font` in the root layout. Stellar addresses and transaction hashes
use `font-mono` and are truncated in the middle in compact views.

## 4. Shape and spacing

- Base radius `--radius: 0.875rem`. Use the scale classes (`rounded-sm` … `rounded-4xl`), never arbitrary radii.
- Spacing uses the Tailwind scale. Page padding `p-6`, `md:p-10` on auth and centered layouts.

## 5. Components and icons

- Components come from shadcn/ui (Base UI) in `components/ui/`. Add new ones with `npx shadcn@latest add <name>`; do not hand-roll an equivalent.
- Icons: **Hugeicons** (`@hugeicons/react` + `@hugeicons/core-free-icons`). No other icon set.
- Empty states use `NoData`, loading uses `Skeleton` (`DAPP.mdc`, `SKELETONS.mdc`).

## 6. Themes and responsiveness

- Every screen works in light and dark themes (`next-themes`, class strategy).
- Every screen works from mobile up; data tables switch to cards below `md` (`DAPP.mdc`).
- Product screens are calm and functional: no marketing hero styles inside the app.

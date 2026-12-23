# Brandbook

Brand identity and color for every UI surface. `DESIGN_SYSTEM.mdc` makes this file and
[`ui-style-guide.md`](ui-style-guide.md) binding: anything not defined in them MUST NOT be
invented in code.

| Document | Owns |
| --- | --- |
| `brandbook.md` (this file) | Logo, icon, color tokens |
| [`ui-style-guide.md`](ui-style-guide.md) | Style principles, typography, shape and surfaces, components, content patterns, states, layout |

To add a token or pattern, add it to the owning document first.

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
| `field` | = `muted` | = `muted` | Input background. |
| `raised` | = `card` | = `card` | Focused input (elevated state). |

- The "accent" in `ui-style-guide.md` is `primary`. The `accent` token above is only a hover and selected surface, never a highlight.
- One `primary` action per view. Everything else uses `outline`, `secondary`, `dashed` or `link`.
- The `secondary` button is the "dark fill" of the style guide: it uses `foreground` as fill and `background` as text (inverts in dark mode). The `secondary` token is a neutral surface, not a button fill.
- No gradients, glows or decorative color outside these tokens.
- Order status uses these same tokens; see [`ui-style-guide.md`](ui-style-guide.md) §5.7 (OD-T09).

## 3. Everything else

Typography, shape, surfaces, components, icons, content patterns, states, themes and
responsiveness are defined in [`ui-style-guide.md`](ui-style-guide.md). Fonts load through
`next/font` in the root layout; components come from shadcn/ui (Base UI) and are added with
`npx shadcn@latest add <name>`; icons are Hugeicons only.

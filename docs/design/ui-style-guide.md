# UI Style & Type Guide

This guide summarizes **how the interface looks and behaves**: visual style, typography, shapes, spacing, components and patterns. It does not include the color palette or brand identity (logo, seal, name, voice). It can be reused in another product by swapping only the color tokens and the brand.

**Binding.** `DESIGN_SYSTEM.mdc` makes this guide and [`brandbook.md`](brandbook.md) mandatory for every agent and every UI surface. The brandbook owns **logo and color tokens**; this guide owns **everything else** (style, type, shape, components, patterns, states). Anything not defined in either document MUST NOT be invented in code. To add a token or pattern, add it to the owning document first.

Tokens and components that this guide names but the code does not have yet are listed in [§11](#11-implementation-status).

---

## 1. Core idea

> _"The aesthetic of someone who measures everything."_

The UI is **sober, precise, with data as the protagonist**. It should feel like a result, not a promise.

| Attribute | How it shows up in the interface |
| --- | --- |
| Direct | One message per screen or block, a single primary action |
| Expert | Clear hierarchy, careful typography, nothing improvised |
| Data-driven | Big figures, small labels, clean charts |
| Premium without showing off | Lots of whitespace, thin lines, zero decorative effects |

**Visual summary:** a calm, dominant background, lots of whitespace, large uppercase headlines, 1 px thin lines, **a single accent**, and data as the hero. Nothing decorative, nothing flashy.

---

## 2. Design principles

1. **One accent per view.** If everything stands out, nothing does. The accent marks **one word or figure** per block and never exceeds ~10 % of the visible area.
2. **Lots of air.** Generous padding, sections that breathe. On graphic pieces, margins of ~8 % of the canvas.
3. **Thin lines.** Dividers and borders are **1 px**. No thick borders.
4. **No effects.** Forbidden: gradients, glow, decorative blur and heavy shadows.
5. **One idea per piece.** Headline of **at most 7–9 words**. The body explains, it doesn't repeat.
6. **A single call to action** per screen or piece, with a direct verb.
7. **Real data.** Don't invent figures. If there is no data, show a visible placeholder (`— —`, "Data pending").
8. **Alternate so it can breathe.** Never two consecutive blocks with the same background when dealing with a sequence of pieces.

The accent is the brandbook `primary` token.

---

## 3. Typography

There are three typographic roles. Each has an exclusive job.

| Role | Current family | Specification |
| --- | --- | --- |
| **Headlines** | Archivo Medium | Weight 500, width 108 % (`font-stretch`), tracking ≈ `0.04em`, **always UPPERCASE**, line-height `1.02` |
| **Text** | Archivo Regular | Body, descriptions, long copy. Short sentences, comfortable mobile reading |
| **Labels & data** | IBM Plex Mono | Only labels, metrics, dates and numeric tables. **Spaced uppercase** (`~0.18em`), small size (`~11 px`) |

In code: fonts load through `next/font` in `src/app/layout.tsx` (Archivo with the `wdth` axis as `font-sans` and `font-heading`, IBM Plex Mono as `font-mono`). Use the `headline` utility for headlines and `label-mono` for labels and data; `Label` already applies `label-mono`.

### How it's applied

- **Headline:** uppercase, compact, with the last word or figure in the accent color. Pattern example: `LOS SISTEMAS CONVIERTEN.`
- **Section label:** mono, tiny, spaced, in a secondary tone. Example: `01 · ESENCIA DE MARCA`.
- **KPI:** large figure in the headline font; label and data source in small mono.
- **Secondary text:** muted tone; hints are even fainter.

### Rules

- Only two families: the sans for headlines/text and the mono for data.
- Never lowercase headlines or headlines over 9 words.
- Numbers in tables and metrics go in mono.
- Stellar addresses, contract ids and transaction hashes go in mono and are truncated in the middle in compact views.

---

## 4. Shape and surfaces

### Surfaces (by role, not by color)

| Role | Use |
| --- | --- |
| `background` | App base background |
| `card` | Cards and panels |
| `field` | Input background |
| `raised` | Elevated state, e.g. a focused input |

### Radii

| Element | Radius |
| --- | --- |
| Cards | `rounded-card` (1.625 rem) |
| Inputs and textareas | `rounded-control` (0.875 rem) |
| Buttons | Pill (fully rounded) |
| Dashboard cards (hard variant) | Small (4–8 px) or square |

### Depth

- **Light mode:** `shadow-card` (`0 1px 2px 0 oklch(0 0 0 / 4%), 0 8px 24px -12px oklch(0 0 0 / 8%)`), a soft, subtle shadow on cards only. Cards use `shadow-card dark:shadow-none`.
- **Dark mode:** no shadow; separation is achieved with a 1 px border.
- Never dramatic shadows, gradients or glows.

### Borders

- Always **1 px** and low luminosity.
- Dividers: 1 px `border-t`.

---

## 5. Base components

All components come from shadcn/ui (Base UI) in `src/components/ui/`, restyled to this guide. Icons are **Hugeicons** only.

### 5.1 Buttons (pill)

| Variant | Use |
| --- | --- |
| `default` | Primary action. **The only dominant accent element** in the view |
| `secondary` | Dark fill, secondary action |
| `outline` | Thin border only, no fill |
| `dashed` | "Add" action |
| `link` | Text-style action |

Rule: **one single primary button per view.**

### 5.2 Inputs and textareas

- `rounded-control` radius.
- Comfortable minimum height: **3.375 rem**.
- `field` background; on focus it becomes `raised`.
- Visible focus with a soft accent ring (`ring-primary/30`) or a 1 px accent outline.
- **Every input and textarea has a `placeholder`:** an example of the value (`e.g. My savings account`, `0.00`) or what
  leaving it empty means (`Any amount`). It never replaces the label or the hint, and never carries a rule the person needs
  while typing.

### 5.3 Choice options

- `choiceOptionVariants` in `src/components/ui/choice-option.tsx`:
  - `list`: options stacked in a list.
  - `segment`: options in horizontal segments.
- `rounded-control`, 1 px border, at least 2.75 rem high. The chosen option has a `foreground` border.
- Checkbox and radio: `control` border; `foreground` fill when checked.

### 5.4 Cards

- `card` surface, 1 px border, `rounded-card`.
- Content with generous padding.
- Header: mono label on top and headline below.

### 5.5 KPI card

1. Small mono label on top.
2. Large figure (in the accent only if it is _the_ key data point).
3. Small mono data source.
4. Optional trend indicator (▲ / ▼), small and functional.

### 5.6 Section header

- A label like `05 · SECTION` on the left and the page number on the right.
- A 1 px line below.

### 5.7 Chips

- Small, in mono or sans, pill shape, thin border and no loud fill. They serve for categories, not actions.
- **Order status chips** (`OD-T09`) are neutral: 1 px `border`, `foreground` text with the state name, and a small dot. Only the dot changes, always with an existing token. The text carries the meaning, never the color alone.

| State | Label | Dot |
| --- | --- | --- |
| `CREATED` | Awaiting deposit | `muted-foreground`, outlined |
| `IN_CUSTODY` | In custody | `primary`, outlined |
| `PAYMENT_MARKED` | Payment marked | `primary`, filled |
| `IN_DISPUTE` | In dispute | `destructive`, filled |
| `COMPLETED` | Completed | `foreground`, filled |
| `CANCELLED` | Cancelled | `muted-foreground`, filled |

- **Offer status chips** follow the same rule:

| Situation | Label | Dot |
| --- | --- | --- |
| `ACTIVE` | Active | `primary`, filled |
| `SOLD_OUT` | Sold out | `muted-foreground`, outlined |
| `WITHDRAWN` | Withdrawn | `muted-foreground`, filled |

### 5.8 Menu

- `popover` surface, 1 px border, `rounded-control`, `shadow-card dark:shadow-none`.
- Items: icon and text, `muted` background when highlighted. The chosen option shows a check. Group names in mono.

### 5.9 Notice

- For errors, warnings and what the person has to do. `card` surface, 1 px border, `rounded-control`, an icon, a short title, one sentence and at most one action (`outline`).
- `error`: only the icon and the title are `destructive`. It is announced to screen readers.
- A notice that appears on a timer, such as the last-minutes warning of a countdown, is not a live region of its own
  (`live={false}`): one live region announces it once, so a screen reader never hears it twice or on every reload.

### 5.10 Steps

- A list in one card, divided by 1 px lines. Each step: state (icon, never the color alone), title, one sentence, and its action or its proof (a link).
- Only the current required step has the primary button; optional ones use `outline`.

### 5.11 List of records

- In one card, divided by 1 px lines. Each record: name, one secondary line, its key data in mono, and its actions in `outline`.
- The `dashed` button to add one goes below the list.
- Forms open in the card, not in a dialog. One at a time: the other actions are disabled while it is open.
- An action that cannot be undone asks in the record itself: one sentence, a `secondary` button that names it, and an `outline`
  one to keep the record, which has the focus.

### 5.12 Dialog

- For one decision that needs its own space and starts from a list, such as accepting an offer. Editing a record stays in the card (§5.11).
- `popover` surface, 1 px border, `rounded-card`, `shadow-card dark:shadow-none`. The rest of the page is under `background` at 80 %, without blur.
- At most `max-w-4xl` wide. Header, body and footer are divided by 1 px lines. Only the body scrolls: the title and the action are always visible.
- From `md` the body has two columns: what the person fills in, and a `muted/50` panel with the result. On a phone, the result comes below.
- Header: a `headline` title, one line and an `outline` icon to close. Footer: one primary button that names the action, and any error.
- At most two large figures: what the person gives and what they get. The rest is a list of names and values.

### 5.13 File drop zone

- For adding one file to a record, such as evidence. It sits in the card of its list (§5.11), never in a dialog.
- An area with a 1 px **dashed** `border`, `rounded-control` and `field` background, like the `dashed` button. Inside: a
  Hugeicons icon in `muted-foreground`, one line (*Drop a file here or choose one*) and the limits in mono (types, size,
  files left) in `foreground`: `muted-foreground` on `field` is below 4.5:1 at that size.
- The way in is always a real button: `outline` *Choose a file*, and below `md` also `outline` *Take photo*. Dropping is
  an extra for a mouse. While a file is dragged over it, the border is solid `foreground`; hover raises the border
  luminosity as everywhere (§7).
- A chosen file replaces the area with one row: a preview (`rounded-control`, 1 px border, the image covered; a PDF shows
  an icon), the name as plain text on one line, its size in mono, and an `outline` icon button to remove it.
- Progress is a 1 px-high bar on `muted` filled with `foreground` (the primary button keeps the only accent), with the
  percentage in mono, announced to screen readers.
- The warnings go above the send button, in a `Notice` (§5.9), before anything is sent. The send button is the primary
  button and names what it sends.

### 5.14 Image viewer

- A Dialog (§5.12) that shows one image of a list. It decides nothing: no primary button and no result panel.
- Header: the file name as plain text in the `headline` title (cut to one line) and one line with the author and the time.
- Body: the image whole (`object-contain`), on `muted/50`, never wider or taller than the body.
- Footer: type, size and hash in mono, and an `outline` link to download it.
- `Escape` and the close icon close it, and the focus goes back to the button that opened it.

---

## 6. Content patterns

### 6.1 Piece types (structure, no colors)

| Type | Structure |
| --- | --- |
| **Method** | Positioning phrase with a closing highlighted in the accent |
| **Real case** | Big figure in the accent, label and source, optional thin-line mini-chart |
| **Educational** | Save-worthy list, one key word highlighted |
| **Relatable** | Chats, translations or comparisons |
| **Call** | CTA or uncomfortable truth, full accent background as the only exception |

All of them carry: **mono label on top, uppercase headline, brand signature at the bottom left**.

These piece types apply to graphic and marketing pieces. Product screens inside the app stay calm and functional: no marketing hero styles.

### 6.2 Dashboards and charts

- Cards on the base background, 1 px borders.
- Figures in the headline font; labels and numeric tables in mono.
- **Thin-line charts (1–1.5 px)**, with the last point or the key figure in the accent.
- No gradient-filled areas and no shadows.
- Small, functional ▲ / ▼ indicators, **never as a background, button or decorative accent**.

### 6.3 Responsive tables and lists

- **Mobile (up to `md`):** card list. Title on top, secondary fields in a **2-column grid** with labels.
- **Tablet and desktop (`md` and up):** table, with `overflow-x-auto` on the wrapper if needed.
- Two sibling blocks (`md:hidden` and `hidden md:block`) fed from the same data.
- Extract shared content (actions, status badge) into small reusable components.

### 6.4 Landing sections

- Each section is a piece: section header (§5.6), one headline, one accent word, and content that fits on one screen.
- Backgrounds alternate between `background` and `muted/50`. Not full `muted`: `muted-foreground` text on it is under 4.5:1.
- `primary` text is at least 1.5 rem: on the dark background it is about 4:1, enough for large text only. Text links are `foreground` with a thin underline that darkens on hover.
- One primary button on the whole page, in the first section.

### 6.5 App shell

- **Banner** first: `muted` strip with a mono label, *Testnet*.
- **Header:** 1 px line below; logo, navigation, account menu. The current section is `foreground` with a 1 px accent line below; the others are `muted-foreground`.
- **Below `lg`:** the navigation becomes a menu.
- The content is at most `max-w-6xl` wide and starts with one `headline`.
- Moving between sections moves neither the navigation nor the title: the scrollbar space is always reserved, and a button
  next to a title does not make its row taller.

---

## 7. States and interaction

| State | Behavior |
| --- | --- |
| **Hover** | Border luminosity goes up; no glow or shadow |
| **Focus** | 1 px accent ring or outline, always visible |
| **Disabled** | Reduced opacity and no interaction |
| **Loading** | Skeleton that mirrors the final structure 1:1 (same regions, sizes and breakpoints) — `SKELETONS.mdc` |
| **Empty** | `NoData` component with a title, optional description and optional action — `DAPP.mdc` |
| **Error** | Error notice with a retry option; does not use `NoData` |

---

## 8. Layout and responsiveness

- **100 % responsive** using all Tailwind breakpoints.
- **Light and dark mode** supported on every component.
- Wide margins and paddings; sections breathe.
- Text must not take up more than half of a graphic piece visually.
- Keep a consistent grid across screens.

---

## 9. What to never do

- Heavy shadows, gradients, glow, decorative blur or thick borders.
- More than one accent color per view or block.
- More than one highlighted word or figure per block.
- Lowercase headlines or headlines over 9 words.
- Typefaces other than the headline/text sans and the data mono.
- Invented figures.
- More than one CTA per screen.
- Ad hoc empty states (always use `NoData`).
- Generic skeletons that don't resemble the loaded UI.
- Raw color values, arbitrary radii or arbitrary shadows in code instead of tokens.

---

## 10. Quick checklist

- [ ] Calm base background, cards with a 1 px border.
- [ ] No heavy shadows, gradients or glow.
- [ ] A single accent per block, ~10 % of the area at most.
- [ ] Uppercase headline, 9 words max.
- [ ] Data, KPIs, labels and tables in mono.
- [ ] One primary button per view.
- [ ] Correct radii: cards `rounded-card`, controls `rounded-control`, buttons pill.
- [ ] Visible focus and hover without effects.
- [ ] Responsive at every breakpoint, cards on mobile and table on desktop.
- [ ] Compatible with light and dark mode.
- [ ] Skeleton faithful to the structure and `NoData` for empty states.

---

## 11. Implementation status

### Implemented

| Item | Where |
| --- | --- |
| Fonts: Archivo (`wdth` axis) and IBM Plex Mono | `src/app/layout.tsx`; `font-sans`, `font-heading`, `font-mono` in `src/app/globals.css` |
| `headline` and `label-mono` utilities | `src/app/globals.css` (`@utility`) |
| `rounded-card` (1.625 rem), `rounded-control` (0.875 rem), `shadow-card` | `src/app/globals.css` (`@theme inline`) |
| `field` / `raised` surfaces (`bg-field`, `bg-raised`) | `src/app/globals.css`; values in `brandbook.md` §2 |
| Pill buttons: `default`, `secondary`, `outline`, `dashed`, `link` (+ `destructive`) | `src/components/ui/button.tsx` |
| Inputs: `rounded-control`, `h-13.5` (3.375 rem), `field` → `raised` on focus, soft `ring-primary/30` | `src/components/ui/input.tsx` |
| Labels in mono | `src/components/ui/label.tsx`, `FieldSeparator` in `src/components/ui/field.tsx` |
| Form parts (`Form`, `FormField`, `FormItem`, `FormLabel`, `FormControl`, `FormDescription`, `FormMessage`) on top of `Field` | `src/components/ui/form.tsx` |
| `Card`: `card` surface, 1 px border, `rounded-card`, `shadow-card dark:shadow-none`, mono label + headline header | `src/components/ui/card.tsx` |
| `ChoiceGroup` and `ChoiceOption` with radio: `list` and `segment` (§5.3) | `src/components/ui/choice-option.tsx` |
| Checkbox: `control` border, `foreground` fill when checked | `src/components/ui/checkbox.tsx` |
| Chip with an optional dot (§5.7); offer and order status chips | `src/components/ui/chip.tsx`, `src/features/offers/ui/offer-situation-chip.tsx`, `src/features/orders/ui/order-status-chip.tsx` |
| Table: 1 px dividers, headers in mono (§6.3) | `src/components/ui/table.tsx` |
| Menu (§5.8) | `src/components/ui/dropdown-menu.tsx` |
| Dialog (§5.12) | `src/components/ui/dialog.tsx` |
| Notice (§5.9) | `src/components/ui/notice.tsx` |
| Textarea (§5.2): same surface, border, focus and placeholder as the input, at least 3 lines | `src/components/ui/textarea.tsx` |
| Steps (§5.10): numbered steps with a state, optional ones with an `outline` action | `src/components/ui/step.tsx` |
| File drop zone (§5.13), image viewer (§5.14) | `src/features/evidence/ui/evidence-uploader.tsx`, `src/features/evidence/ui/image-viewer.tsx` |
| `NoData`, `Skeleton` | `src/components/shared/no-data.tsx`, `src/components/ui/skeleton.tsx` |
| Toast: `popover` surface, 1 px border, `shadow-card dark:shadow-none`, Hugeicons | `src/components/ui/sonner.tsx` |

### Pending

Whoever first needs one adds it **as specified in this guide** (components in `src/components/ui/`) in the same change, then moves it to the table above — never an approximation with arbitrary values.

| Item | Guide says |
| --- | --- |
| — | Nothing pending |

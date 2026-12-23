# Research: Landing and Get Started (F-08)

Checked on 2026-12-23.

| Fact | Source | Effect |
| --- | --- | --- |
| The escrow viewer is `https://viewer.trustlesswork.com`: paste a contract id to see milestones, roles and balances. It shows "Testnet". It does not say whether it reads v2 contracts. | The site | Linked as an escrow viewer for testnet, with no claim about v2. F-04 checks it with a real contract |
| Core API v2 is beta, testnet only, not audited | `docs/platforms/trustless-work.md` TW-ENV-1 | Notice section |
| Cavos wallets are self-custodial, without a seed phrase; Google, GitHub and email sign-in | `docs/platforms/cavos.md` CV-1, CV-3 | Cavos text |
| `develop` is the default branch, so `git clone` and `/blob/HEAD/` use it | GitHub | Document links use `HEAD` and survive a change of default branch |
| `robots.ts` and `sitemap.ts` are cached at build; `metadataBase` resolves relative addresses; a page's metadata replaces the layout's by field | `node_modules/next/dist/docs/app/api-reference/` | Canonical goes in the page, not in the root layout, or `/login` would inherit it |
| A page blocked in `robots.txt` never shows its `noindex` | Search engine documentation | App pages use `noindex`; `robots.txt` blocks only `/api/` |
| `cavos.xyz` and `docs.cavos.xyz` answer 403 to GitHub Actions and 200 to a person | First run of `links.yml` | A 403 or 429 is skipped as not verified; a 404, a 5xx or no answer fails |

## Decisions

- **Preview image as a file** (`opengraph-image.png`), not generated in code. The generator does not read CSS variables, so it would need raw color values, which the design system forbids. Cost: a rebrand replaces the file.
- **Section backgrounds alternate** between `background` and `muted/50`. Full `muted` leaves `muted-foreground` at 4.3:1 in light theme, under the 4.5:1 minimum.
- **No small text in `primary`**: on the dark background it is about 4:1. It is used in headlines of at least 24 px and the main button. Lighthouse found this at 20 px.
- **One command creates `.env` with its key** (`sed … .env.example > .env`), instead of asking to edit the file. It works in macOS, Linux and Git Bash.
- **External links in their own test suite**, like the database tests, so `pnpm test` needs no network.

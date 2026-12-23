# Next.js template

This is a Next.js template with shadcn/ui.

## Adding components

To add components to your app, run the following command:

```bash
npx shadcn@latest add button
```

This will place the ui components in the `components` directory.

## Using components

To use the components in your app, import them as follows:

```tsx
import { Button } from "@/components/ui/button";
```

## Spec-Driven Development

This repo follows [GitHub Spec Kit](https://github.com/github/spec-kit), set up from
[sdd-vibecoding-template](https://github.com/JoelVR17/sdd-vibecoding-template).
[`AGENTS.md`](AGENTS.md) is the contract every coding agent follows.

```bash
./scripts/setup.sh    # installs uv, specify-cli, RTK and Caveman (idempotent)
```

Then, inside your agent (Claude Code, Cursor or Cline):

```
/speckit.constitution → /speckit.specify → /speckit.clarify → /speckit.plan
                      → /speckit.tasks   → /speckit.analyze  → /speckit.implement
```

Each feature gets its own branch and `specs/<n>-<slug>/` directory. See
[docs/TEMPLATE_USAGE.md](docs/TEMPLATE_USAGE.md) for the full guide.

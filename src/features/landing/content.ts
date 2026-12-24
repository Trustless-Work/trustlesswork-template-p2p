import { repositoryLinks, trustlessWorkLinks } from "./links"

/**
 * What is not built yet. Update it, and the text about each provider in
 * `views/landing-view.tsx`, when F-05 ships the payment and the release.
 */
export const NOT_BUILT_YET =
  "Paying, releasing the escrow and disputes are not built yet."

export const reasons = [
  {
    label: "Custody",
    title: "No counterparty risk",
    text: "The USDC is locked before the buyer pays. Neither side has to send first and hope.",
  },
  {
    label: "Payment",
    title: "Direct payment",
    text: "The buyer pays the seller by bank transfer or any method they agree on. The platform never receives that money.",
  },
  {
    label: "Disputes",
    title: "Neutral disputes",
    text: "If they disagree, the USDC stays locked until an arbiter reviews the evidence and decides.",
  },
] as const

export const steps = [
  {
    title: "Publish",
    text: "One person publishes an offer and another accepts it. The conditions are now fixed.",
  },
  {
    title: "Deposit",
    text: "The seller deposits the USDC in the escrow, and the platform verifies it.",
  },
  {
    title: "Pay",
    text: "The buyer pays the seller directly and marks the order as paid.",
  },
  {
    title: "Release",
    text: "The seller checks their account and confirms. The USDC, minus fees, goes to the buyer.",
  },
] as const

export const trustlessWorkResources = [
  {
    title: "Website",
    text: "What the escrow service offers",
    href: trustlessWorkLinks.site,
  },
  {
    title: "Documentation",
    text: "API, SDKs and escrow lifecycle",
    href: trustlessWorkLinks.docs,
  },
  {
    title: "Backoffice",
    text: "Create your API key",
    href: trustlessWorkLinks.backoffice,
  },
  {
    title: "Escrow viewer",
    text: "Inspect an escrow by its contract ID",
    href: trustlessWorkLinks.viewer,
  },
] as const

/** The same commands as "Run it locally" in the README; a test compares them. */
export const commands = [
  {
    title: "Get the code",
    command: `git clone ${repositoryLinks.repository}.git\ncd trustlesswork-template-p2p`,
  },
  {
    title: "Create .env with your own key",
    command:
      'sed "s|^DATA_ENCRYPTION_KEY=.*|DATA_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env.example > .env',
  },
  {
    title: "Start everything",
    command: "docker compose up",
  },
  {
    title: "Create the tables, in another terminal",
    command: "docker compose exec app pnpm db:migrate",
  },
] as const

export const guides = [
  { title: "README", href: repositoryLinks.readme },
  { title: "Setup guide", href: repositoryLinks.setupGuide },
  { title: "Documentation", href: repositoryLinks.documentation },
  { title: "Repository", href: repositoryLinks.repository },
] as const

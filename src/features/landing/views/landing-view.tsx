import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"

import { ExternalLink } from "@/components/shared/external-link"
import { Logo } from "@/components/shared/logo"
import { TextLink } from "@/components/shared/text-link"
import { buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardLabel,
  CardTitle,
} from "@/components/ui/card"

import {
  guides,
  NOT_BUILT_YET,
  reasons,
  steps,
  trustlessWorkResources,
} from "../content"
import { cavosLinks, internalLinks, repositoryLinks } from "../links"
import { CommandList } from "../ui/command-list"
import { LandingSection } from "../ui/landing-section"

export const LandingView = () => (
  <>
    <header className="px-6 py-5 md:px-10">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
        <Logo />
        <p className="rounded-full border px-3 py-1 label-mono">Testnet only</p>
      </div>
    </header>

    <main>
      <section aria-labelledby="hero" className="px-6 md:px-10">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 py-10 md:py-24">
          <p className="label-mono text-muted-foreground">
            P2P exchange template
          </p>
          <h1
            id="hero"
            className="max-w-4xl headline text-4xl text-balance md:text-6xl"
          >
            Trade with strangers without blind{" "}
            <span className="text-primary">trust</span>
          </h1>
          <p className="max-w-2xl text-lg text-pretty">
            A Next.js template for a P2P exchange: the seller&rsquo;s USDC waits
            in a Trustless Work escrow while the buyer pays the seller directly.
          </p>
          <div className="flex flex-wrap gap-3">
            {/* Prefetching would download the providers of the wallet layout. */}
            <Link
              href={internalLinks.app}
              prefetch={false}
              className={buttonVariants({ size: "lg" })}
            >
              Launch app
            </Link>
            <ExternalLink
              href={repositoryLinks.repository}
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              View on GitHub
            </ExternalLink>
          </div>
          <div className="max-w-2xl text-sm text-muted-foreground">
            <p>
              Work in progress. The local environment, sign-in, the test
              wallet, offers and orders are ready. {NOT_BUILT_YET}
            </p>
            <TextLink href={repositoryLinks.status}>
              See what works today
            </TextLink>
          </div>
        </div>
      </section>

      <LandingSection
        id="why"
        number={1}
        label="Why escrow"
        title="Nobody has to trust"
        accent="first"
      >
        <ul className="grid gap-4 md:grid-cols-3">
          {reasons.map(({ label, title, text }) => (
            <li key={title} className="flex">
              <Card className="flex-1">
                <CardHeader>
                  <CardLabel>{label}</CardLabel>
                  <CardTitle>{title}</CardTitle>
                </CardHeader>
                <CardContent>{text}</CardContent>
              </Card>
            </li>
          ))}
        </ul>
      </LandingSection>

      <LandingSection
        id="how"
        number={2}
        label="How it works"
        title="Four steps from offer to"
        accent="release"
      >
        <ol className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8">
          {steps.map(({ title, text }, index) => (
            <li key={title} className="flex flex-col gap-2 border-t pt-4">
              <p aria-hidden className="label-mono text-muted-foreground">
                Step {index + 1}
              </p>
              <h3 className="headline text-lg">{title}</h3>
              <p className="text-sm text-muted-foreground">{text}</p>
            </li>
          ))}
        </ol>
      </LandingSection>

      <LandingSection
        id="trustless-work"
        number={3}
        label="Powered by Trustless Work"
        title="The money waits in"
        accent="escrow"
      >
        <div className="grid gap-6 lg:grid-cols-2 lg:gap-12">
          <div className="flex flex-col gap-4 text-pretty">
            <p className="md:text-lg">
              Trustless Work provides the escrow, the center of this template.
              Each order is designed to have its own contract on Stellar that
              holds the USDC.
            </p>
            <p className="text-muted-foreground">
              The contract pays the buyer, returns the USDC to the seller or
              follows the arbiter&rsquo;s decision. The buyer and the seller
              sign with their own wallets.
            </p>
            <p className="text-sm text-muted-foreground">
              The integration is specified and is not connected yet.
            </p>
          </div>
          <ul className="flex flex-col divide-y self-start rounded-card border bg-card shadow-card dark:shadow-none">
            {trustlessWorkResources.map(({ title, text, href }) => (
              <li key={title}>
                <ExternalLink
                  href={href}
                  className="group flex items-center justify-between gap-4 rounded-card px-6 py-4"
                >
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium underline decoration-border underline-offset-4 transition-colors group-hover:decoration-foreground">
                      {title}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {text}
                    </span>
                  </span>
                  <HugeiconsIcon
                    icon={ArrowUpRight01Icon}
                    className="size-5 shrink-0"
                    aria-hidden
                  />
                </ExternalLink>
              </li>
            ))}
          </ul>
        </div>
      </LandingSection>

      <LandingSection
        id="cavos"
        number={4}
        label="Wallets by Cavos"
        title="Sign in and get a"
        accent="wallet"
        compact
      >
        <div className="flex max-w-2xl flex-col gap-3 text-sm">
          <p className="text-muted-foreground">
            Cavos gives each person a self-custodial Stellar wallet when they
            sign in with Google, GitHub or email. There is no seed phrase to
            write down. To try it, create a free Cavos app and add its App ID.
          </p>
          <div className="flex flex-wrap gap-x-6">
            <TextLink href={cavosLinks.site}>Cavos website</TextLink>
            <TextLink href={cavosLinks.docs}>Cavos documentation</TextLink>
          </div>
        </div>
      </LandingSection>

      <LandingSection
        id="get-started"
        number={5}
        label="Get started"
        title="Run it on your"
        accent="computer"
      >
        <div className="grid gap-5 lg:grid-cols-3 lg:gap-12">
          <div className="lg:col-span-2">
            <CommandList />
          </div>
          <div className="flex flex-col gap-3 text-sm">
            <p>
              You need Git and Docker, with Docker running. When it is ready,
              open <code className="font-mono text-xs">localhost:3000</code>.
            </p>
            <ul className="flex flex-wrap gap-x-6 lg:flex-col">
              {guides.map(({ title, href }) => (
                <li key={title}>
                  <TextLink href={href}>{title}</TextLink>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </LandingSection>

      <LandingSection
        id="notice"
        number={6}
        label="Notice"
        title="Test network only. No real"
        accent="money"
        compact
      >
        <p className="max-w-2xl text-sm text-muted-foreground">
          This template runs only on the Stellar test network. Trustless Work v2
          is in beta and has not been audited. Do not use it with real money.
        </p>
      </LandingSection>
    </main>

    <footer className="border-t px-6 py-8 md:px-10">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
        <Logo />
        <p className="text-sm text-muted-foreground">
          P2P exchange template. Testnet only, not audited.
        </p>
      </div>
    </footer>
  </>
)

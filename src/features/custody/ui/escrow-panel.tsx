import { Figures } from "@/components/shared/figures"
import { TextLink } from "@/components/shared/text-link"
import {
  accountUrl,
  shortenAddress,
  transactionUrl,
} from "@/helpers/stellar.helper"
import { amountText } from "@/helpers/trade-text.helper"

import type {
  EscrowParty,
  EscrowRole,
  LiveEscrow,
} from "../schemas/escrow-panel.schema"

const PARTY_LABELS: Readonly<Record<EscrowParty, string>> = {
  buyer: "Buyer",
  seller: "Seller",
  platform: "Platform",
  arbiter: "Arbiter",
  settlementResolver: "Settlement resolver",
  admin: "Admin",
  unknown: "Unknown wallet",
}

const ROLE_LABELS: Readonly<Record<EscrowRole, string>> = {
  approver: "approver",
  serviceProvider: "service provider",
  releaseSigner: "release signer",
  disputeResolver: "dispute resolver",
  receiver: "receiver",
  platform: "platform",
  admin: "admin",
  observer: "observer",
}

const timeFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "medium",
})

/** One row per wallet, with every escrow role it holds. */
function walletsOf(roles: LiveEscrow["roles"]) {
  const wallets = new Map<string, { name: EscrowParty; roles: string[] }>()
  for (const { role, address, name } of roles) {
    const wallet = wallets.get(address) ?? { name, roles: [] }
    wallet.roles.push(ROLE_LABELS[role])
    wallets.set(address, wallet)
  }
  return [...wallets]
}

const Section = ({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) => (
  <section className="flex flex-col gap-3 border-t pt-4">
    <h3 className="label-mono text-muted-foreground">{title}</h3>
    {children}
  </section>
)

/** Live from Trustless Work. Its text comes from the chain: React shows it as text. */
export const EscrowPanel = ({ escrow }: { escrow: LiveEscrow }) => {
  const asset = (amount: LiveEscrow["amount"]) =>
    amountText(amount, escrow.assetCode)

  return (
    <div className="flex flex-col gap-4">
      <Figures
        rows={[
          { label: "Status", value: escrow.status },
          { label: "Amount", value: asset(escrow.amount) },
          { label: "Balance", value: asset(escrow.balance) },
          { label: "Contract", value: shortenAddress(escrow.contractId) },
        ]}
      />
      <Section title="Milestone">
        <p className="text-sm break-words">{escrow.milestone.description}</p>
        <p className="font-mono text-sm text-muted-foreground">
          {escrow.milestone.status} ·{" "}
          {escrow.milestone.approved ? "approved" : "not approved"}
        </p>
      </Section>
      <Section title="Roles">
        <ul className="flex flex-col divide-y">
          {walletsOf(escrow.roles).map(([address, { name, roles }]) => (
            <li
              key={address}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{PARTY_LABELS[name]}</p>
                <p className="text-sm text-muted-foreground">
                  {roles.join(", ")}
                </p>
              </div>
              <TextLink href={accountUrl(address)}>
                <span className="font-mono">{shortenAddress(address)}</span>
              </TextLink>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Deposits">
        {escrow.deposits.length === 0 ? (
          <p className="text-sm text-muted-foreground">No deposits yet.</p>
        ) : (
          <ol className="flex flex-col divide-y">
            {escrow.deposits.map(({ txHash, amount, fromName, at }) => (
              <li
                key={txHash}
                className="flex flex-col items-start gap-1 py-3 first:pt-0 last:pb-0"
              >
                <p className="font-mono text-sm">{asset(amount)}</p>
                <p className="text-sm text-muted-foreground">
                  From {PARTY_LABELS[fromName].toLowerCase()} ·{" "}
                  <time dateTime={at} className="font-mono text-xs">
                    {timeFormat.format(new Date(at))}
                  </time>
                </p>
                <TextLink href={transactionUrl(txHash)}>
                  View transaction
                </TextLink>
              </li>
            ))}
          </ol>
        )}
        {escrow.depositsHasMore && (
          <p className="text-sm text-muted-foreground">
            The escrow viewer lists the other deposits.
          </p>
        )}
      </Section>
      <div className="flex flex-col items-start gap-1 border-t pt-4">
        <TextLink href={escrow.viewerUrl}>Open in the escrow viewer</TextLink>
        <TextLink href={escrow.explorerUrl}>View on Stellar Expert</TextLink>
      </div>
    </div>
  )
}

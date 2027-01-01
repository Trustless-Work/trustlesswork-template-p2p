import { compareAmounts } from "./money"
import { areWalletsDistinct } from "./order-state-machine"
import type { DecimalAmount } from "@/types"

/** The frozen conditions of an order that go on-chain (BR-07, `OD-B13`). Nothing personal. */
export interface FrozenEscrowTerms {
  readonly orderId: string
  readonly sellerAddress: string
  readonly buyerAddress: string
  readonly assetCode: string
  readonly assetAmount: DecimalAmount
  readonly protocolFeePercent: string
  readonly platformFeePercent: string
}

/** The wallets of an escrow that are not the parties (escrow-integration.md §2). */
export interface EscrowPlatformWallets {
  readonly platform: string
  readonly settlementResolver: string
  readonly admin: string
  readonly arbiter: string
}

/** Lists are mutable only because the SDK payload types take them so. */
export interface EscrowRoles {
  readonly approvers: string[]
  readonly serviceProviders: string[]
  readonly releaseSigners: string[]
  readonly disputeResolvers: string[]
  readonly receiver: string
  readonly platform: string
  readonly admin: string
  readonly observers: string[]
}

/** The deploy payload of escrow-integration.md §3. */
export interface EscrowConfig {
  readonly signer: string
  readonly engagementId: string
  readonly title: string
  readonly description: string
  readonly amount: DecimalAmount
  /** Percent, as the API takes it (TW-API-7). */
  readonly platformFee: string
  readonly trustline: { readonly contractId: string; readonly symbol: string }
  readonly roles: EscrowRoles
  readonly milestones: {
    readonly description: string
    readonly status: "pending"
    readonly approvalsTarget: 1
  }[]
}

/** What the contract holds, as far as the deposit depends on it. */
export interface DeployedEscrow {
  readonly engagementId: string
  readonly amount: DecimalAmount
  /** Percent (TW-API-7). */
  readonly platformFee: number
  readonly trustline: { readonly address: string }
  readonly roles: EscrowRoles
  /** Reads have `approvals.target`, not `approvalsTarget` (research §1). */
  readonly milestones: readonly {
    readonly description: string
    readonly approvals: { readonly target: number }
  }[]
}

export const MILESTONE_DESCRIPTION = "Buyer pays seller off-chain"
/** The buyer's payment notice on milestone 0 (OD-T14): a signal, never an approval (TW-LC-2). */
export const MILESTONE_STATUS_PAID = "payment_marked"

/**
 * Where Trustless Work takes its protocol fee: argument 1 of every `resolve_dispute` and
 * `withdraw_remaining_funds` it builds. Measured on testnet (F-06 research §2); only testnet is
 * supported (setup.md §7). A build that names another address is never signed.
 */
export const TRUSTLESS_WORK_FEE_ADDRESS =
  "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF"

/** Two roles share a wallet (TW-ROLE-1, TW-ROLE-2, TW-ROLE-3, `OD-B06`). */
export class EscrowRolesError extends Error {
  constructor() {
    super("The wallets of the escrow are not all different")
    this.name = "EscrowRolesError"
  }
}

/**
 * The escrow of an order, only from its frozen conditions and the platform wallets. Throws
 * `EscrowRolesError` before anything is built when two roles share a wallet.
 */
export function buildEscrowConfig(
  terms: FrozenEscrowTerms,
  wallets: EscrowPlatformWallets,
  assetContractId: string
): EscrowConfig {
  // All six differ: admin apart from every role (TW-ROLE-1), resolvers apart from every role
  // (TW-ROLE-2), so neither party can be a resolver, who cannot dispute (TW-ROLE-3).
  const isDistinct = areWalletsDistinct({
    buyerAddress: terms.buyerAddress,
    sellerAddress: terms.sellerAddress,
    platformAddresses: [
      wallets.platform,
      wallets.settlementResolver,
      wallets.admin,
      wallets.arbiter,
    ],
  })
  if (!isDistinct) throw new EscrowRolesError()

  const { orderId, sellerAddress, buyerAddress, assetCode, assetAmount } = terms
  return {
    signer: sellerAddress,
    engagementId: orderId,
    title: `P2P order ${orderId}`,
    description:
      `${assetAmount} ${assetCode}, protocol fee ${terms.protocolFeePercent} %, ` +
      `platform fee ${terms.platformFeePercent} %`,
    amount: assetAmount,
    platformFee: terms.platformFeePercent,
    trustline: { contractId: assetContractId, symbol: assetCode },
    roles: {
      approvers: [sellerAddress],
      serviceProviders: [buyerAddress],
      releaseSigners: [sellerAddress],
      disputeResolvers: [wallets.arbiter, wallets.settlementResolver],
      receiver: buyerAddress,
      platform: wallets.platform,
      admin: wallets.admin,
      observers: [],
    },
    milestones: [
      {
        description: MILESTONE_DESCRIPTION,
        status: "pending",
        approvalsTarget: 1,
      },
    ],
  }
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join()

/** The fields where the contract differs from the configuration. Empty when it matches. */
export function escrowMismatches(
  expected: EscrowConfig,
  deployed: DeployedEscrow
): string[] {
  const { roles } = expected
  const checks: [field: string, matches: boolean][] = [
    ["engagementId", deployed.engagementId === expected.engagementId],
    ["amount", compareAmounts(deployed.amount, expected.amount) === 0],
    ["platformFee", deployed.platformFee === Number(expected.platformFee)],
    ["trustline", deployed.trustline.address === expected.trustline.contractId],
    ["roles.approvers", sameSet(deployed.roles.approvers, roles.approvers)],
    [
      "roles.serviceProviders",
      sameSet(deployed.roles.serviceProviders, roles.serviceProviders),
    ],
    [
      "roles.releaseSigners",
      sameSet(deployed.roles.releaseSigners, roles.releaseSigners),
    ],
    [
      "roles.disputeResolvers",
      sameSet(deployed.roles.disputeResolvers, roles.disputeResolvers),
    ],
    ["roles.receiver", deployed.roles.receiver === roles.receiver],
    ["roles.platform", deployed.roles.platform === roles.platform],
    ["roles.admin", deployed.roles.admin === roles.admin],
    ["roles.observers", sameSet(deployed.roles.observers, roles.observers)],
    [
      "milestones",
      deployed.milestones.length === expected.milestones.length &&
        deployed.milestones.every(
          (milestone, index) =>
            milestone.description === expected.milestones[index]?.description &&
            milestone.approvals.target ===
              expected.milestones[index]?.approvalsTarget
        ),
    ],
  ]
  return checks.filter(([, matches]) => !matches).map(([field]) => field)
}

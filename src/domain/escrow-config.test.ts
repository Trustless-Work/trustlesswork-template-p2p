import { describe, expect, it } from "vitest"

import type { DecimalAmount } from "@/types"

import {
  buildEscrowConfig,
  type DeployedEscrow,
  type EscrowPlatformWallets,
  EscrowRolesError,
  escrowMismatches,
  type FrozenEscrowTerms,
} from "./escrow-config"

const terms: FrozenEscrowTerms = {
  orderId: "0195f3a2-7c41-7d2e-9b11-4f6a8c2d9e01",
  sellerAddress: "GSELLER",
  buyerAddress: "GBUYER",
  assetCode: "USDC",
  assetAmount: "12.3456789" as DecimalAmount,
  protocolFeePercent: "0.3",
  platformFeePercent: "1",
}
const wallets: EscrowPlatformWallets = {
  platform: "GPLATFORM",
  settlementResolver: "GRESOLVER",
  admin: "GADMIN",
  arbiter: "GARBITER",
}
const SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"

describe("buildEscrowConfig (escrow-integration §3)", () => {
  it("fixes the payload: frozen conditions and platform wallets only", () => {
    expect(buildEscrowConfig(terms, wallets, SAC)).toMatchInlineSnapshot(`
      {
        "amount": "12.3456789",
        "description": "12.3456789 USDC, protocol fee 0.3 %, platform fee 1 %",
        "engagementId": "0195f3a2-7c41-7d2e-9b11-4f6a8c2d9e01",
        "milestones": [
          {
            "approvalsTarget": 1,
            "description": "Buyer pays seller off-chain",
            "status": "pending",
          },
        ],
        "platformFee": "1",
        "roles": {
          "admin": "GADMIN",
          "approvers": [
            "GSELLER",
          ],
          "disputeResolvers": [
            "GARBITER",
            "GRESOLVER",
          ],
          "observers": [],
          "platform": "GPLATFORM",
          "receiver": "GBUYER",
          "releaseSigners": [
            "GSELLER",
          ],
          "serviceProviders": [
            "GBUYER",
          ],
        },
        "signer": "GSELLER",
        "title": "P2P order 0195f3a2-7c41-7d2e-9b11-4f6a8c2d9e01",
        "trustline": {
          "contractId": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
          "symbol": "USDC",
        },
      }
    `)
  })

  it.each([
    ["the seller is the buyer", { buyerAddress: "GSELLER" }, {}],
    ["a party is the admin (TW-ROLE-1)", { sellerAddress: "GADMIN" }, {}],
    ["the platform is the admin (TW-ROLE-1)", {}, { platform: "GADMIN" }],
    [
      "the buyer is a resolver (TW-ROLE-2, TW-ROLE-3)",
      { buyerAddress: "GARBITER" },
      {},
    ],
    [
      "the seller is the settlement resolver (TW-ROLE-2)",
      { sellerAddress: "GRESOLVER" },
      {},
    ],
    ["the platform is a resolver (TW-ROLE-2)", {}, { platform: "GRESOLVER" }],
    [
      "the arbiter is the settlement resolver (TW-ROLE-2)",
      {},
      { arbiter: "GRESOLVER" },
    ],
    ["a party is the platform", { buyerAddress: "GPLATFORM" }, {}],
  ])("refuses before building: %s", (_, termChange, walletChange) => {
    expect(() =>
      buildEscrowConfig(
        { ...terms, ...termChange },
        { ...wallets, ...walletChange },
        SAC
      )
    ).toThrow(EscrowRolesError)
  })
})

describe("escrowMismatches", () => {
  const expected = buildEscrowConfig(terms, wallets, SAC)
  const deployed: DeployedEscrow = {
    engagementId: terms.orderId,
    amount: "12.3456789" as DecimalAmount,
    platformFee: 1,
    trustline: { address: SAC },
    milestones: [
      { description: "Buyer pays seller off-chain", approvals: { target: 1 } },
    ],
    roles: {
      ...expected.roles,
      // Order of a list does not matter.
      disputeResolvers: ["GRESOLVER", "GARBITER"],
    },
  }

  it("matches the contract of this configuration", () => {
    expect(escrowMismatches(expected, deployed)).toEqual([])
    // The chain answers 7 decimals; the order may have fewer.
    const whole = buildEscrowConfig(
      { ...terms, assetAmount: "10" as DecimalAmount },
      wallets,
      SAC
    )
    expect(
      escrowMismatches(whole, {
        ...deployed,
        amount: "10.0000000" as DecimalAmount,
      })
    ).toEqual([])
  })

  it.each<[string, Partial<DeployedEscrow>]>([
    ["engagementId", { engagementId: "another order" }],
    ["amount", { amount: "12.3456788" as DecimalAmount }],
    ["platformFee", { platformFee: 2 }],
    ["trustline", { trustline: { address: "CANOTHER" } }],
    ["milestones", { milestones: [] }],
    [
      "milestones",
      {
        milestones: [
          {
            description: "Buyer pays seller off-chain",
            approvals: { target: 2 },
          },
        ],
      },
    ],
    [
      "milestones",
      {
        milestones: [
          { description: "Something else", approvals: { target: 1 } },
        ],
      },
    ],
    [
      "milestones",
      {
        milestones: [
          {
            description: "Buyer pays seller off-chain",
            approvals: { target: 1 },
          },
          {
            description: "Buyer pays seller off-chain",
            approvals: { target: 1 },
          },
        ],
      },
    ],
  ])("names %s when it differs", (field, change) => {
    expect(escrowMismatches(expected, { ...deployed, ...change })).toEqual([
      field,
    ])
  })

  it.each<[string, Partial<DeployedEscrow["roles"]>]>([
    ["roles.approvers", { approvers: ["GBUYER"] }],
    ["roles.serviceProviders", { serviceProviders: ["GSELLER"] }],
    ["roles.releaseSigners", { releaseSigners: ["GSELLER", "GBUYER"] }],
    ["roles.disputeResolvers", { disputeResolvers: ["GARBITER"] }],
    ["roles.receiver", { receiver: "GSELLER" }],
    ["roles.platform", { platform: "GOTHER" }],
    ["roles.admin", { admin: "GOTHER" }],
    ["roles.observers", { observers: ["GOTHER"] }],
  ])("names %s when it differs", (field, change) => {
    expect(
      escrowMismatches(expected, {
        ...deployed,
        roles: { ...deployed.roles, ...change },
      })
    ).toEqual([field])
  })
})

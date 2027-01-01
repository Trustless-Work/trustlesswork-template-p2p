import { describe, expect, it, vi } from "vitest"

import type { DecimalAmount, StellarContractAddress } from "@/types"

import {
  type AdapterOptions,
  createTrustlessWorkAdapter,
  type DeployEscrowInput,
} from "./client"
import { EscrowServiceError } from "./errors"
import buildFixture from "./fixtures/build.json"
import buildDeployFixture from "./fixtures/build-deploy.json"
import balancesFixture from "./fixtures/escrow-balances.json"
import depositsFixture from "./fixtures/escrow-deposits.json"
import eventsFixture from "./fixtures/escrow-events.json"
import adminEventsFixture from "./fixtures/escrow-events-admin.json"
import detailFixture from "./fixtures/escrow-detail.json"
import alreadyReleased from "./fixtures/problem-escrow-already-released.json"
import signerNotBoth from "./fixtures/problem-signer-must-be-approver-and-release-signer.json"
import simulationFailed from "./fixtures/problem-simulation-failed.json"
import onChainFixture from "./fixtures/onchain-escrow.json"
import authMissing from "./fixtures/problem-auth-credential-missing.json"
import badRequest from "./fixtures/problem-bad-request.json"
import notFound from "./fixtures/problem-escrow-not-found.json"
import feeBumpRejected from "./fixtures/problem-fee-bump-rejected.json"
import trustlineMissing from "./fixtures/problem-receiver-trustline-missing.json"
import tooManyRequests from "./fixtures/problem-too-many-requests.json"
import tooLate from "./fixtures/problem-tx-too-late.json"
import unknownMethod from "./fixtures/problem-unknown-contract-method.json"
import sendDeployed from "./fixtures/send-deployed.json"
import sendLagging from "./fixtures/send-indexer-lagging.json"
import sendSubmitted from "./fixtures/send-submitted.json"
import alreadyInDispute from "./fixtures/problem-escrow-already-in-dispute.json"
import notInDispute from "./fixtures/problem-escrow-not-in-dispute.json"
import alreadyResolved from "./fixtures/problem-escrow-already-resolved.json"
import disputeAlreadyReleased from "./fixtures/problem-dispute-escrow-already-released.json"
import openedForResolution from "./fixtures/problem-escrow-opened-for-dispute-resolution.json"
import amountsNotPositive from "./fixtures/problem-escrow-amounts-to-transfer-should-be-positive.json"

// Fixtures. Recorded from read-only calls to https://beta.api.trustlesswork.com on
// 2026-12-24: escrow-detail, escrow-deposits, onchain-escrow, escrow-balances and the
// problems escrow-not-found (404), bad-request (400), unknown-contract-method (503) and
// auth-credential-missing (401). Recorded from the testnet escrows of T008 (2026-12-24):
// build-deploy, build (fund), send-deployed and send-submitted; their unsignedXdr is a
// placeholder. Written from the vendor docs, because no run produced them:
// send-indexer-lagging and the problems too-many-requests, tx-too-late,
// fee-bump-rejected and receiver-trustline-missing. Recorded from builds that sign nothing
// (2026-12-25, F-05 T001): escrow-already-released and signer-must-be-approver-and-release-signer
// (approve-and-release on a released testnet escrow, by its seller and by its buyer) and
// simulation-failed (a status change on that released escrow). Recorded from the F-06 runs on
// testnet (2027-01-01, `specs/012-cancellation-time-limits/research.md` §4–§5): the six dispute
// problems (already-in-dispute, not-in-dispute, already-resolved, dispute-escrow-already-released,
// opened-for-dispute-resolution, amounts-to-transfer-should-be-positive); the harness log cut each
// body inside `extensions`, so its `type` and `method` are written from the other problems.

const BASE = "https://tw.test"
const KEY = "key-id.key-secret"
const CONTRACT = detailFixture.escrow.contractId as StellarContractAddress
const SELLER = "GAISZS57X2XZCIVCHUPDUN6SVX4CDLYH2Y5CBHLEM42T4RT46Y2FGZJJ"
const BUYER = "GA6NTRUOMSO5LKSU7WCS3QM6VJ6NMXWO64F6WRZV56RPPV6KWJ5HLYJB"
const SIGNED_XDR = "AAAAAgAAAABzaWduZWQ="

interface Recorded {
  readonly status: number
  readonly body?: unknown
  readonly headers?: Record<string, string>
}

function answer({ status, body, headers }: Recorded): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })
}

/** A fetch that answers a recorded response and keeps what it was asked. */
function recorded(response: Recorded) {
  return vi.fn<typeof fetch>(async () => answer(response))
}

/** A fetch that never answers, like a stuck upstream: only the abort signal ends it. */
const hanging: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))
  })

function adapter(
  fetchImpl: typeof fetch,
  options: Partial<AdapterOptions> = {}
) {
  return createTrustlessWorkAdapter({
    baseURL: BASE,
    apiKey: KEY,
    fetch: fetchImpl,
    ...options,
  })
}

async function failure(promise: Promise<unknown>): Promise<EscrowServiceError> {
  const error: unknown = await promise.catch((cause) => cause)
  if (!(error instanceof EscrowServiceError)) {
    throw new Error(`Expected an EscrowServiceError, got ${String(error)}`)
  }
  return error
}

function request(fetchMock: ReturnType<typeof recorded>) {
  const [input, init] = fetchMock.mock.calls[0] ?? []
  const headers = new Headers(init?.headers)
  return {
    url: String(input),
    method: init?.method ?? "GET",
    apiKey: headers.get("x-api-key"),
    body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    hasTimeout: init?.signal instanceof AbortSignal,
  }
}

const DEPLOY: DeployEscrowInput = {
  signer: SELLER,
  engagementId: "order-1",
  title: "P2P order order-1",
  description: "1.0000001 USDC, protocol fee 0.3 %, platform fee 1 %",
  amount: "1.0000001" as DecimalAmount,
  platformFee: "1.5",
  roles: {
    approvers: [SELLER],
    serviceProviders: [BUYER],
    releaseSigners: [SELLER],
    disputeResolvers: [
      "GBCCFS4H55BV52M5TAYHB5DZ2HIRKW6J4JRMFXLCHH2JRE6NMCOKTLAP",
    ],
    receiver: BUYER,
    platform: "GDJNNT6DCIETEKWEXUNEUYTJXA4UQCB672PIPAUPURIY7Z73I3TV3SDT",
    admin: "GBJXYNFTFSFD2GFKQ6HEHINKBUND4LAQ5J4P4AADSOC47DN7DU55OIVP",
    observers: [],
  },
  milestones: [
    {
      description: "Buyer pays seller off-chain",
      status: "pending",
      approvalsTarget: 1,
    },
  ],
  trustline: {
    contractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    symbol: "USDC",
  },
}

describe("a build: buildDeploy", () => {
  it("sends numbers to the single-release path with the key, and returns the build", async () => {
    const fetchMock = recorded({ status: 200, body: buildDeployFixture })

    await expect(adapter(fetchMock).buildDeploy(DEPLOY)).resolves.toEqual(
      buildDeployFixture
    )
    const sent = request(fetchMock)
    expect(sent.url).toBe(`${BASE}/escrow/single-release/v2/deploy`)
    expect(sent.method).toBe("POST")
    expect(sent.apiKey).toBe(KEY)
    expect(sent.hasTimeout).toBe(true)
    expect(sent.body).toMatchObject({ amount: 1.0000001, platformFee: 1.5 })
  })

  it("keeps code, status and trace of a 4xx, without its detail", async () => {
    const error = await failure(
      adapter(recorded({ status: 422, body: trustlineMissing })).buildDeploy(
        DEPLOY
      )
    )

    expect(error).toMatchObject({
      kind: "rejected",
      operation: "buildDeploy",
      status: 422,
      code: "ESCROW_RECEIVER_TRUSTLINE_MISSING",
      traceId: trustlineMissing.traceId,
    })
    expect(error.message).not.toContain(trustlineMissing.detail)
  })

  it("is rate limited by a 429, with Retry-After", async () => {
    const error = await failure(
      adapter(
        recorded({
          status: 429,
          body: tooManyRequests,
          headers: { "Retry-After": "7" },
        })
      ).buildDeploy(DEPLOY)
    )

    expect(error).toMatchObject({
      kind: "rate_limited",
      code: "TOO_MANY_REQUESTS",
      retryAfterSeconds: 7,
    })
  })

  it("times out when the service does not answer", async () => {
    const error = await failure(
      adapter(hanging, { timeoutMs: 20 }).buildDeploy(DEPLOY)
    )

    expect(error).toMatchObject({ kind: "timeout", status: null, code: null })
  })

  it("fails safely on an unexpected shape (G-12)", async () => {
    const withoutContract = { ...buildDeployFixture, contractId: undefined }
    const error = await failure(
      adapter(recorded({ status: 200, body: withoutContract })).buildDeploy(
        DEPLOY
      )
    )

    expect(error.kind).toBe("unexpected")
  })

  it("refuses an amount it cannot send exactly, before any call", async () => {
    const fetchMock = recorded({ status: 200, body: buildDeployFixture })

    await expect(
      adapter(fetchMock).buildDeploy({
        ...DEPLOY,
        amount: "100000000" as DecimalAmount,
      })
    ).rejects.toThrow(RangeError)
    await expect(
      adapter(fetchMock).buildDeploy({ ...DEPLOY, platformFee: "100" })
    ).rejects.toThrow(RangeError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("buildFund, buildChangeMilestoneStatus and buildApproveAndRelease", () => {
  it("funds with a number amount", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    await expect(
      adapter(fetchMock).buildFund({
        contractId: CONTRACT,
        signer: SELLER,
        amount: "1.5000001" as DecimalAmount,
      })
    ).resolves.toEqual(buildFixture)
    expect(request(fetchMock)).toMatchObject({
      url: `${BASE}/escrow/single-release/v2/fund`,
      body: { contractId: CONTRACT, signer: SELLER, amount: 1.5000001 },
    })
  })

  it("G-10: approves and releases on the single-release path the SDK lacks", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    await expect(
      adapter(fetchMock).buildApproveAndRelease({
        contractId: CONTRACT,
        signer: SELLER,
        milestoneIndexes: [0],
      })
    ).resolves.toEqual(buildFixture)
    expect(request(fetchMock)).toMatchObject({
      url: `${BASE}/escrow/single-release/v2/approve-and-release-milestones`,
      method: "POST",
      apiKey: KEY,
      hasTimeout: true,
      body: { contractId: CONTRACT, signer: SELLER, milestoneIndexes: [0] },
    })
  })

  it("ESCROW_ALREADY_RELEASED: a 409 refusal with its code and trace (FR-016)", async () => {
    const error = await failure(
      adapter(
        recorded({ status: 409, body: alreadyReleased })
      ).buildApproveAndRelease({
        contractId: CONTRACT,
        signer: SELLER,
        milestoneIndexes: [0],
      })
    )

    expect(error).toMatchObject({
      kind: "rejected",
      operation: "buildApproveAndRelease",
      status: 409,
      code: "ESCROW_ALREADY_RELEASED",
      traceId: alreadyReleased.traceId,
    })
    expect(error.message).not.toContain(alreadyReleased.detail)
  })

  it("a release by a wallet missing a role: 403 with its code", async () => {
    const error = await failure(
      adapter(
        recorded({ status: 403, body: signerNotBoth })
      ).buildApproveAndRelease({
        contractId: CONTRACT,
        signer: BUYER,
        milestoneIndexes: [0],
      })
    )

    expect(error).toMatchObject({
      kind: "rejected",
      status: 403,
      code: "ESCROW_SIGNER_MUST_BE_APPROVER_AND_RELEASE_SIGNER",
    })
  })

  it("FR-017: returns the remaining funds on the single-release path, signed by the resolver, amounts as numbers", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })
    const resolver = "GBF2V3TQXUC7G5E2GHFPMJ5MLMEOIGLN6KO7IIFIPLMCXG3NJYJ52RAD"

    await expect(
      adapter(fetchMock).buildWithdrawRemainingFunds({
        contractId: CONTRACT,
        signer: resolver,
        distributions: [
          { address: SELLER, amount: "0.0500000" as DecimalAmount },
        ],
      })
    ).resolves.toEqual(buildFixture)
    expect(request(fetchMock)).toMatchObject({
      url: `${BASE}/escrow/single-release/v2/withdraw-remaining-funds`,
      method: "POST",
      apiKey: KEY,
      hasTimeout: true,
      body: {
        contractId: CONTRACT,
        disputeResolver: resolver,
        distributions: [{ address: SELLER, amount: 0.05 }],
      },
    })
  })

  it("a refused excess return keeps its operation and code", async () => {
    const error = await failure(
      adapter(
        recorded({ status: 503, body: simulationFailed })
      ).buildWithdrawRemainingFunds({
        contractId: CONTRACT,
        signer: SELLER,
        distributions: [{ address: SELLER, amount: "1" as DecimalAmount }],
      })
    )

    expect(error).toMatchObject({
      operation: "buildWithdrawRemainingFunds",
      status: 503,
      code: simulationFailed.code,
    })
  })

  it("marks milestone 0 with the buyer as service provider, on the single-release path (FR-007)", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    await expect(
      adapter(fetchMock).buildChangeMilestoneStatus({
        contractId: CONTRACT,
        signer: BUYER,
        status: "payment_marked",
        evidence: "p2p-evidence:01a2aa36-0000-7000-8000-000000000001",
      })
    ).resolves.toEqual(buildFixture)
    expect(request(fetchMock)).toMatchObject({
      url: `${BASE}/escrow/single-release/v2/change-milestone-status`,
      method: "POST",
      apiKey: KEY,
      hasTimeout: true,
      body: {
        contractId: CONTRACT,
        serviceProvider: BUYER,
        updates: [
          {
            index: 0,
            newStatus: "payment_marked",
            newEvidence: "p2p-evidence:01a2aa36-0000-7000-8000-000000000001",
          },
        ],
      },
    })
  })

  it("sends no evidence field without a receipt: the escrow keeps its evidence", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    await adapter(fetchMock).buildChangeMilestoneStatus({
      contractId: CONTRACT,
      signer: BUYER,
      status: "payment_marked",
    })

    expect(request(fetchMock).body).toEqual({
      contractId: CONTRACT,
      serviceProvider: BUYER,
      updates: [{ index: 0, newStatus: "payment_marked" }],
    })
  })

  it("a status change the contract refuses (a released escrow) is unavailable, with its code", async () => {
    const error = await failure(
      adapter(
        recorded({ status: 503, body: simulationFailed })
      ).buildChangeMilestoneStatus({
        contractId: CONTRACT,
        signer: BUYER,
        status: "payment_marked",
      })
    )

    expect(error).toMatchObject({
      kind: "unavailable",
      operation: "buildChangeMilestoneStatus",
      code: "STELLAR_SIMULATION_FAILED",
    })
  })

  it("without an API key: no status change is built", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    const error = await failure(
      adapter(fetchMock, { apiKey: undefined }).buildChangeMilestoneStatus({
        contractId: CONTRACT,
        signer: BUYER,
        status: "payment_marked",
      })
    )

    expect(error.code).toBe("TRUSTLESS_WORK_NOT_CONFIGURED")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("times out on our own calls too", async () => {
    const error = await failure(
      adapter(hanging, { timeoutMs: 20 }).buildApproveAndRelease({
        contractId: CONTRACT,
        signer: SELLER,
        milestoneIndexes: [0],
      })
    )

    expect(error.kind).toBe("timeout")
  })
})

describe("F-06: buildDispute and buildResolveDispute (FR-013, FR-014)", () => {
  const PLATFORM = "GB7TQW4FBSNVZIWYW5M7DP5Z6JTFTXX7GOWNUGM6JJQ7YX5M2O2GNXEU"
  const RESOLVER = "GDJSTKZQHENQ3NIR74KKZ666WVHRZXG2XFANKAWUL3VGRFTEEJ6PYGPJ"
  const REASON = "CANCELLATION 0194f5a2-0000-7000-8000-000000000001"
  const dispute = (fetchMock: typeof fetch) =>
    adapter(fetchMock).buildDispute({
      contractId: CONTRACT,
      signer: PLATFORM,
      reason: REASON,
    })
  const resolve = (
    fetchMock: typeof fetch,
    distributions = [{ address: SELLER, amount: "1.2440206" as DecimalAmount }]
  ) =>
    adapter(fetchMock).buildResolveDispute({
      contractId: CONTRACT,
      disputeResolver: RESOLVER,
      distributions,
    })

  it("disputes on the single-release v2 path, signed by the platform wallet, with the reason", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    await expect(dispute(fetchMock)).resolves.toEqual(buildFixture)
    expect(request(fetchMock)).toEqual({
      url: `${BASE}/escrow/single-release/v2/dispute`,
      method: "POST",
      apiKey: KEY,
      hasTimeout: true,
      body: { contractId: CONTRACT, signer: PLATFORM, reason: REASON },
    })
  })

  it("resolves on the single-release v2 path, by the resolver, amounts as numbers", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    await expect(resolve(fetchMock)).resolves.toEqual(buildFixture)
    expect(request(fetchMock)).toEqual({
      url: `${BASE}/escrow/single-release/v2/resolve-dispute`,
      method: "POST",
      apiKey: KEY,
      hasTimeout: true,
      body: {
        contractId: CONTRACT,
        disputeResolver: RESOLVER,
        distributions: [{ address: SELLER, amount: 1.2440206 }],
      },
    })
  })

  it("refuses an empty distributions list, or an amount it cannot send, before any call", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })

    await expect(resolve(fetchMock, [])).rejects.toThrow(RangeError)
    await expect(
      resolve(fetchMock, [
        { address: SELLER, amount: "100000000" as DecimalAmount },
      ])
    ).rejects.toThrow(RangeError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ["dispute", alreadyInDispute, 409],
    ["dispute", alreadyResolved, 409],
    ["dispute", disputeAlreadyReleased, 409],
    ["resolve", notInDispute, 409],
    ["resolve", amountsNotPositive, 422],
    ["dispute", openedForResolution, 409],
  ] as const)(
    "a %s refused with %s: rejected, with its operation, code and trace",
    async (step, problem, status) => {
      const fetchMock = recorded({ status, body: problem })
      const error = await failure(
        step === "dispute" ? dispute(fetchMock) : resolve(fetchMock)
      )

      expect(error).toMatchObject({
        kind: "rejected",
        operation: step === "dispute" ? "buildDispute" : "buildResolveDispute",
        status,
        code: problem.code,
        traceId: problem.traceId,
      })
      expect(error.message).not.toContain(problem.detail)
    }
  )

  it("fails safely on a build answer of the wrong shape", async () => {
    const error = await failure(
      dispute(recorded({ status: 200, body: { unsignedXdr: "AAAA" } }))
    )

    expect(error).toMatchObject({
      kind: "unexpected",
      operation: "buildDispute",
    })
  })

  it("without an API key: nothing is built", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })
    const error = await failure(
      adapter(fetchMock, { apiKey: undefined }).buildResolveDispute({
        contractId: CONTRACT,
        disputeResolver: RESOLVER,
        distributions: [{ address: SELLER, amount: "1" as DecimalAmount }],
      })
    )

    expect(error).toMatchObject({ kind: "unavailable" })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("a submit: sendTransaction", () => {
  it.each([
    [sendSubmitted, { result: "submitted" }],
    [sendLagging, { result: "indexer_lagging" }],
    [sendDeployed, { result: "deployed", contractId: sendDeployed.contractId }],
  ])("TW-TX-3: reads answer %#", async (body, expected) => {
    const fetchMock = recorded({ status: 200, body })

    await expect(
      adapter(fetchMock).sendTransaction(SIGNED_XDR)
    ).resolves.toEqual({
      txHash: body.txHash,
      ledger: body.ledger,
      ...expected,
    })
    expect(request(fetchMock)).toMatchObject({
      url: `${BASE}/stellar/send-transaction`,
      body: { signedXdr: SIGNED_XDR },
    })
  })

  it("a 429: rate limited, Retry-After kept", async () => {
    const error = await failure(
      adapter(
        recorded({
          status: 429,
          body: tooManyRequests,
          headers: { "retry-after": "3" },
        })
      ).sendTransaction(SIGNED_XDR)
    )

    expect(error).toMatchObject({
      kind: "rate_limited",
      status: 429,
      traceId: tooManyRequests.traceId,
      retryAfterSeconds: 3,
    })
  })

  it("a refusal before the network: its code", async () => {
    const error = await failure(
      adapter(recorded({ status: 422, body: feeBumpRejected })).sendTransaction(
        SIGNED_XDR
      )
    )

    expect(error).toMatchObject({
      kind: "rejected",
      code: "STELLAR_TX_FEE_BUMP_REJECTED",
    })
  })

  it("a code too long to store: unexpected, without the code", async () => {
    const error = await failure(
      adapter(
        recorded({ status: 422, body: { ...tooLate, code: "X".repeat(81) } })
      ).sendTransaction(SIGNED_XDR)
    )

    expect(error).toMatchObject({ kind: "unexpected", code: null })
  })

  it("a 4xx that may have landed: its code and trace", async () => {
    const error = await failure(
      adapter(recorded({ status: 422, body: tooLate })).sendTransaction(
        SIGNED_XDR
      )
    )

    expect(error).toMatchObject({
      kind: "rejected",
      code: "STELLAR_TX_TOO_LATE",
      traceId: tooLate.traceId,
    })
  })

  it("a timeout after sending", async () => {
    const error = await failure(
      adapter(hanging, { timeoutMs: 20 }).sendTransaction(SIGNED_XDR)
    )

    expect(error).toMatchObject({ kind: "timeout" })
  })

  it("an unexpected success shape", async () => {
    const error = await failure(
      adapter(
        recorded({ status: 200, body: { txHash: "nope" } })
      ).sendTransaction(SIGNED_XDR)
    )

    expect(error).toMatchObject({ kind: "unexpected" })
  })

  it("a network failure: unavailable", async () => {
    const error = await failure(
      adapter(
        vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"))
      ).sendTransaction(SIGNED_XDR)
    )

    expect(error).toMatchObject({
      kind: "unavailable",
      status: null,
    })
  })

  it("without an API key: nothing is sent", async () => {
    const fetchMock = recorded({ status: 200, body: sendSubmitted })
    const error = await failure(
      adapter(fetchMock, { apiKey: undefined }).sendTransaction(SIGNED_XDR)
    )

    expect(error).toMatchObject({
      kind: "unavailable",
      code: "TRUSTLESS_WORK_NOT_CONFIGURED",
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("a read: readEscrow", () => {
  it("reads the recorded detail", async () => {
    const detail = await adapter(
      recorded({ status: 200, body: detailFixture })
    ).readEscrow(CONTRACT)

    expect(detail.escrow).toMatchObject({
      contractId: CONTRACT,
      type: "single-release",
      contractVersion: "v2",
      amount: "1",
      lastLedgerSeq: 6407085,
      snapshot: { engagementId: "e2e-identity-1798059039897" },
    })
    expect(detail.deposits[0]).toMatchObject({
      amount: "1",
      ledgerSeq: 6407082,
    })
    expect(detail).toMatchObject({ depositsHasMore: false, depositsTotal: 1 })
  })

  it.each([
    [404, notFound, "ESCROW_NOT_FOUND"],
    [400, badRequest, "BAD_REQUEST"],
    [401, authMissing, "AUTH_CREDENTIAL_MISSING"],
  ])("rejects a recorded %d by code", async (status, body, code) => {
    const error = await failure(
      adapter(recorded({ status, body })).readEscrow(CONTRACT)
    )

    expect(error).toMatchObject({
      kind: "rejected",
      status,
      code,
      traceId: body.traceId,
    })
  })

  it("is rate limited by a 429 without a body or Retry-After", async () => {
    const error = await failure(
      adapter(recorded({ status: 429 })).readEscrow(CONTRACT)
    )

    expect(error).toMatchObject({
      kind: "rate_limited",
      code: null,
      retryAfterSeconds: null,
    })
  })

  it("times out", async () => {
    const error = await failure(
      adapter(hanging, { timeoutMs: 20 }).readEscrow(CONTRACT)
    )

    expect(error.kind).toBe("timeout")
  })

  it.each([
    ["a missing field", { ...detailFixture, depositsTotal: undefined }],
    [
      "a number amount",
      { ...detailFixture, escrow: { ...detailFixture.escrow, amount: 1 } },
    ],
    ["an HTML page", "<html>Bad gateway</html>"],
  ])("fails safely on %s", async (_name, body) => {
    const error = await failure(
      adapter(recorded({ status: 200, body })).readEscrow(CONTRACT)
    )

    expect(error.kind).toBe("unexpected")
  })

  it("a 4xx without Problem Details is unexpected", async () => {
    const error = await failure(
      adapter(recorded({ status: 404, body: "Not Found" })).readEscrow(CONTRACT)
    )

    expect(error).toMatchObject({ kind: "unexpected", status: 404, code: null })
  })
})

describe("the reads the SDK lacks", () => {
  it("reads a deposits page with the cursor", async () => {
    const fetchMock = recorded({ status: 200, body: depositsFixture })

    await expect(
      adapter(fetchMock).readEscrowDeposits(CONTRACT, "next/page")
    ).resolves.toMatchObject({
      hasMore: false,
      nextCursor: null,
      data: [{ amount: "1" }],
    })
    expect(request(fetchMock).url).toBe(
      `${BASE}/escrows/${CONTRACT}/deposits?limit=200&cursor=next%2Fpage`
    )
  })

  it("reads a page of escrow events, oldest first, from the live rows (T014)", async () => {
    const fetchMock = recorded({ status: 200, body: eventsFixture })

    const page = await adapter(fetchMock).readEscrowEvents(
      CONTRACT,
      "next/page"
    )

    expect(request(fetchMock).url).toBe(
      `${BASE}/escrows/${CONTRACT}/events?limit=100&order=asc&cursor=next%2Fpage`
    )
    expect(page.data.map(({ kind }) => kind)).toEqual([
      "tw_init",
      "tw_fund",
      "tw_ms_change",
      "tw_dispute",
      "tw_disp_resolve",
    ])
    expect(page.data[3]).toMatchObject({
      actor: null,
      ledgerSeq: 6425092,
      payload: { signer: expect.stringMatching(/^G/) },
    })
  })

  it("reads the admin's update and milestone events (T014)", async () => {
    const fetchMock = recorded({ status: 200, body: adminEventsFixture })

    const page = await adapter(fetchMock).readEscrowEvents(CONTRACT)

    expect(request(fetchMock).url).toBe(
      `${BASE}/escrows/${CONTRACT}/events?limit=100&order=asc`
    )
    expect(page.data.map(({ kind }) => kind)).toContain("tw_update")
    expect(page.data.map(({ kind }) => kind)).toContain("tw_ms_manage")
  })

  it("reads the newest events first when asked (FR-031: the end of a flooded escrow)", async () => {
    const fetchMock = recorded({ status: 200, body: adminEventsFixture })

    await adapter(fetchMock).readEscrowEvents(CONTRACT, "next/page", "desc")

    expect(request(fetchMock).url).toBe(
      `${BASE}/escrows/${CONTRACT}/events?limit=100&order=desc&cursor=next%2Fpage`
    )
  })

  it("refuses an events page whose ledger is not a number", async () => {
    const [first] = eventsFixture.data
    const fetchMock = recorded({
      status: 200,
      body: { ...eventsFixture, data: [{ ...first, ledgerSeq: "soon" }] },
    })

    await expect(
      adapter(fetchMock).readEscrowEvents(CONTRACT)
    ).rejects.toMatchObject({
      kind: "unexpected",
      operation: "readEscrowEvents",
    })
  })

  it("TW-API-6: reads on-chain numbers as 7-decimal amounts", async () => {
    const fetchMock = recorded({ status: 200, body: onChainFixture })
    const escrow = await adapter(fetchMock).readOnChainEscrow(CONTRACT)

    expect(request(fetchMock).url).toBe(
      `${BASE}/escrow/single-release/v2/${CONTRACT}`
    )
    expect(escrow).toMatchObject({
      amount: "1.0000000",
      platformFee: 1,
      trustline: {
        address: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      },
      milestones: [{ approvals: { target: 1 } }],
      dispute: { isDisputed: false },
      released: false,
    })
  })

  it("an on-chain read of a non-escrow is unavailable, not proof (503)", async () => {
    const error = await failure(
      adapter(recorded({ status: 503, body: unknownMethod })).readOnChainEscrow(
        CONTRACT
      )
    )

    expect(error).toMatchObject({
      kind: "unavailable",
      status: 503,
      code: "STELLAR_UNKNOWN_CONTRACT_METHOD",
      traceId: unknownMethod.traceId,
    })
  })

  it("refuses an on-chain amount at or above 10^8", async () => {
    const error = await failure(
      adapter(
        recorded({
          status: 200,
          body: { ...onChainFixture, amount: 100_000_000 },
        })
      ).readOnChainEscrow(CONTRACT)
    )

    expect(error.kind).toBe("unexpected")
  })

  it("reads the on-chain balance of the escrow", async () => {
    const fetchMock = recorded({ status: 200, body: balancesFixture })

    await expect(adapter(fetchMock).readOnChainBalance(CONTRACT)).resolves.toBe(
      "1.0000000"
    )
    expect(request(fetchMock).url).toBe(
      `${BASE}/escrow/single-release/v2/escrow-balances?addresses=${CONTRACT}`
    )
  })

  it("an answer without this escrow's balance is unexpected", async () => {
    const error = await failure(
      adapter(recorded({ status: 200, body: [] })).readOnChainBalance(CONTRACT)
    )

    expect(error.kind).toBe("unexpected")
  })
})

describe("the API key (FR-006)", () => {
  it("is never sent on to another host by a redirect", async () => {
    const fetchMock = recorded({ status: 200, body: buildFixture })
    const call = adapter(fetchMock)

    await call.buildFund({
      contractId: CONTRACT,
      signer: SELLER,
      amount: "1" as DecimalAmount,
    })
    await call.buildApproveAndRelease({
      contractId: CONTRACT,
      signer: SELLER,
      milestoneIndexes: [0],
    })

    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.redirect).toBe("error")
    }
  })
})

describe("server-only (FR-006)", () => {
  it("cannot be loaded where server-only code is rejected", async () => {
    vi.resetModules()
    // Its own import must refuse, not only the one of the env module it reads.
    vi.doMock("@/lib/env/server", () => ({ serverEnv: {} }))
    vi.doMock("server-only", () => {
      throw new Error("client bundle")
    })

    try {
      await expect(import("./client")).rejects.toThrow()
    } finally {
      vi.doUnmock("server-only")
      vi.doUnmock("@/lib/env/server")
    }
  })
})

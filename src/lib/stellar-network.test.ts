import { beforeEach, describe, expect, it, vi } from "vitest"

import { http, HttpError } from "@/lib/http"

import { hasEnoughXlm, isWalletReady } from "@/helpers/wallet-readiness.helper"
import releaseEffects from "./fixtures/horizon-effects-t008-release.json"
import horizonRelease from "./fixtures/horizon-transaction-release.json"
import rpcMarkPaid from "./fixtures/rpc-transaction-mark-paid.json"
import {
  findTransaction,
  fundWithFriendbot,
  readLandedInvocation,
  readTransactionEffects,
  readTransactionSource,
  readWallet,
} from "./stellar-network"

vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  http: { get: vi.fn(), post: vi.fn() },
}))

const asset = { code: "USDC", issuer: "GISSUER" }
const native = { asset_type: "native", balance: "9999.5000000" }
const line = {
  asset_type: "credit_alphanum4",
  asset_code: "USDC",
  asset_issuer: "GISSUER",
  balance: "20.0000000",
}

function answer(balances: unknown[]) {
  vi.mocked(http.get).mockResolvedValue({ balances })
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe("readWallet", () => {
  it("is ready with XLM and the trustline", async () => {
    answer([line, native])
    const wallet = await readWallet("GA", asset)

    expect(wallet).toEqual({
      exists: true,
      xlm: "9999.5000000",
      hasTrustline: true,
      assetBalance: "20.0000000",
    })
    expect(isWalletReady(wallet)).toBe(true)
  })

  it("does not accept an asset with the same code from another issuer", async () => {
    answer([native, { ...line, asset_issuer: "GFAKE" }])
    const wallet = await readWallet("GA", asset)

    expect(wallet.hasTrustline).toBe(false)
    expect(isWalletReady(wallet)).toBe(false)
  })

  it("an account created without XLM is not funded", async () => {
    answer([{ ...native, balance: "0.0000000" }, line])
    const wallet = await readWallet("GA", asset)

    expect(hasEnoughXlm(wallet)).toBe(false)
    expect(isWalletReady(wallet)).toBe(false)
  })

  it("an account that does not exist is a wallet to prepare, not an error", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "not_found", status: 404 })
    )

    await expect(readWallet("GA", asset)).resolves.toMatchObject({
      exists: false,
      hasTrustline: false,
    })
  })

  it("a network that does not answer is an error, not a missing wallet", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "network", status: null })
    )

    await expect(readWallet("GA", asset)).rejects.toThrow()
  })
})

describe("fundWithFriendbot", () => {
  it("returns the transaction", async () => {
    vi.mocked(http.get).mockResolvedValue({ hash: "abc" })
    await expect(fundWithFriendbot("GA")).resolves.toBe("abc")
  })

  it("does not fail when the account was already funded", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "validation", status: 400 })
    )
    await expect(fundWithFriendbot("GA")).resolves.toBeNull()
  })

  it("fails when friendbot is limited or down", async () => {
    vi.mocked(http.get).mockRejectedValue(
      new HttpError("x", { kind: "rate_limited", status: 429 })
    )
    await expect(fundWithFriendbot("GA")).rejects.toThrow()
  })
})

describe("findTransaction", () => {
  const HASH =
    "d5423b6258b1c78a3e8d19f7a18dc99dc491c854f875274fd13c46449f9fbb43"
  const since = new Date("2026-12-24T08:57:00.000Z")
  // Shapes of live testnet answers (2026-12-24), without the XDR fields.
  const rpcAnswer = (result: object) => ({
    jsonrpc: "2.0",
    id: 1,
    result: {
      latestLedger: 6415977,
      latestLedgerCloseTime: "1798103544",
      oldestLedger: 6295018,
      oldestLedgerCloseTime: "1797498744",
      txHash: HASH,
      applicationOrder: 0,
      feeBump: false,
      ...result,
    },
  })

  it("asks Stellar RPC once, and reads status, ledger and the window", async () => {
    vi.mocked(http.post).mockResolvedValue(
      rpcAnswer({ status: "SUCCESS", ledger: 6415793, createdAt: "1798102624" })
    )

    expect(await findTransaction(HASH, since)).toEqual({
      source: "rpc",
      status: "SUCCESS",
      ledger: 6415793,
      closedAt: new Date(1798102624 * 1000),
      latestLedgerCloseTime: new Date(1798103544 * 1000),
      oldestLedgerCloseTime: new Date(1797498744 * 1000),
    })
    expect(http.post).toHaveBeenCalledOnce()
    expect(vi.mocked(http.post).mock.calls[0][1]).toMatchObject({
      method: "getTransaction",
      params: { hash: HASH },
    })
    expect(http.get).not.toHaveBeenCalled()
  })

  it("keeps a not found inside the window of the node on RPC", async () => {
    vi.mocked(http.post).mockResolvedValue(
      rpcAnswer({ status: "NOT_FOUND", ledger: 0, createdAt: "0" })
    )

    expect(await findTransaction(HASH, since)).toMatchObject({
      source: "rpc",
      status: "NOT_FOUND",
      ledger: null,
      closedAt: null,
    })
    expect(http.get).not.toHaveBeenCalled()
  })

  it("outside retention, reads the Horizon root and then the hash", async () => {
    const old = new Date("2026-12-01T00:00:00.000Z")
    vi.mocked(http.post).mockResolvedValue(
      rpcAnswer({ status: "NOT_FOUND", ledger: 0, createdAt: "0" })
    )
    vi.mocked(http.get)
      .mockResolvedValueOnce({
        history_latest_ledger_closed_at: "2026-12-24T09:12:24Z",
      })
      .mockRejectedValueOnce(
        new HttpError("Not found", { kind: "not_found", status: 404 })
      )

    expect(await findTransaction(HASH, old)).toEqual({
      source: "horizon",
      found: null,
      latestLedgerCloseTime: new Date("2026-12-24T09:12:24Z"),
    })
    expect(vi.mocked(http.get).mock.calls.map(([url]) => url)).toEqual([
      "https://horizon-testnet.stellar.org",
      `https://horizon-testnet.stellar.org/transactions/${HASH}`,
    ])

    vi.mocked(http.get)
      .mockResolvedValueOnce({
        history_latest_ledger_closed_at: "2026-12-24T09:12:24Z",
      })
      .mockResolvedValueOnce({
        successful: true,
        ledger: 6415793,
        created_at: "2026-12-24T08:57:04Z",
      })
    expect(await findTransaction(HASH, old)).toMatchObject({
      found: { successful: true, ledger: 6415793 },
    })
  })

  it("throws when RPC is down or answers an error", async () => {
    vi.mocked(http.post).mockRejectedValueOnce(
      new HttpError("down", { kind: "network", status: null })
    )
    await expect(findTransaction(HASH, since)).rejects.toThrow()

    vi.mocked(http.post).mockResolvedValueOnce({
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32600, message: "invalid" },
    })
    await expect(findTransaction(HASH, since)).rejects.toThrow()
  })
})

describe("readTransactionEffects", () => {
  const RELEASE =
    "b8c833564311033bfab0ec5d68f4e5579569f197645f5fccc3946f8994432d3d"
  const record = (index: number) => ({
    type: "contract_debited",
    paging_token: `27557231725924353-${index}`,
    created_at: "2026-12-24T09:31:12Z",
  })

  it("reads the recorded T008 release: three credits with exact amounts", async () => {
    vi.mocked(http.get).mockResolvedValueOnce(releaseEffects)

    const effects = await readTransactionEffects(RELEASE)

    expect(
      effects
        .filter(({ type }) => type === "account_credited")
        .map(({ account, amount, asset_code }) => [account, amount, asset_code])
    ).toEqual([
      [
        "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF",
        "0.0037020",
        "USDC",
      ],
      [
        "GB7TQW4FBSNVZIWYW5M7DP5Z6JTFTXX7GOWNUGM6JJQ7YX5M2O2GNXEU",
        "0.0123402",
        "USDC",
      ],
      [
        "GB7734Z3XAJUTYYNOIFF32LFLZIOCDL4D53XSVFZGH7NTKHW3VK4RT4A",
        "1.2179784",
        "USDC",
      ],
    ])
    expect(effects).toHaveLength(6)
    expect(vi.mocked(http.get).mock.calls[0]?.[0]).toBe(
      `https://horizon-testnet.stellar.org/transactions/${RELEASE}/effects?order=asc&limit=200`
    )
  })

  it("reads every page, from the last paging token", async () => {
    const full = Array.from({ length: 200 }, (_, index) => record(index))
    vi.mocked(http.get)
      .mockResolvedValueOnce({ _embedded: { records: full } })
      .mockResolvedValueOnce({ _embedded: { records: [record(200)] } })

    expect(await readTransactionEffects(RELEASE)).toHaveLength(201)
    expect(vi.mocked(http.get).mock.calls[1]?.[0]).toBe(
      `https://horizon-testnet.stellar.org/transactions/${RELEASE}/effects?order=asc&limit=200&cursor=27557231725924353-199`
    )
  })

  it("throws when not ingested yet, down, malformed or endless", async () => {
    vi.mocked(http.get).mockRejectedValueOnce(
      new HttpError("x", { kind: "not_found", status: 404 })
    )
    await expect(readTransactionEffects(RELEASE)).rejects.toThrow()

    vi.mocked(http.get).mockResolvedValueOnce({ records: [] })
    await expect(readTransactionEffects(RELEASE)).rejects.toThrow()

    const full = Array.from({ length: 200 }, (_, index) => record(index))
    vi.mocked(http.get).mockResolvedValue({ _embedded: { records: full } })
    await expect(readTransactionEffects(RELEASE)).rejects.toThrow(
      "more effect pages"
    )
  })
})

describe("readTransactionSource", () => {
  const HASH =
    "3633eba850d326faae368be0efb309ac0e9acd31932f940187a360b230702b61"
  const SOURCE = "GDJSTKZQHENQ3NIR74KKZ666WVHRZXG2XFANKAWUL3VGRFTEEJ6PYGPJ"

  it("reads who submitted a landed transaction", async () => {
    vi.mocked(http.get).mockResolvedValueOnce({
      successful: true,
      source_account: SOURCE,
    })

    await expect(readTransactionSource(HASH)).resolves.toBe(SOURCE)
    expect(vi.mocked(http.get).mock.calls[0]?.[0]).toBe(
      `https://horizon-testnet.stellar.org/transactions/${HASH}`
    )
  })

  it("refuses an answer with no account address", async () => {
    vi.mocked(http.get).mockResolvedValueOnce({ source_account: "nobody" })

    await expect(readTransactionSource(HASH)).rejects.toThrow()
  })
})

describe("readLandedInvocation (FR-033)", () => {
  const notFound = {
    jsonrpc: "2.0",
    id: 1,
    result: {
      status: "NOT_FOUND",
      latestLedger: 6442643,
      latestLedgerCloseTime: "1798236874",
      oldestLedger: 6321684,
      oldestLedgerCloseTime: "1797632075",
    },
  }

  it("decodes a notice from Stellar RPC, with its place in the ledger", async () => {
    vi.mocked(http.post).mockResolvedValueOnce(rpcMarkPaid)

    const landed = await readLandedInvocation(rpcMarkPaid.result.txHash)

    expect(landed).toMatchObject({
      successful: true,
      ledger: 6425090,
      applicationOrder: 11,
      call: {
        functionName: "change_milestone_status",
        source: "GCE436RDOFJHMKWMOH3O5BVQH4VAPAJZNQXVJUAK5LXJJDGSJ2AUZD6M",
      },
    })
    expect(vi.mocked(http.post).mock.calls[0]?.[1]).toMatchObject({
      method: "getTransaction",
      params: { hash: rpcMarkPaid.result.txHash },
    })
    expect(http.get).not.toHaveBeenCalled()
  })

  it("past the RPC window, reads Horizon: the order from the paging token (TOID)", async () => {
    vi.mocked(http.post).mockResolvedValueOnce(notFound)
    vi.mocked(http.get).mockResolvedValueOnce(horizonRelease)

    const landed = await readLandedInvocation(horizonRelease.hash)

    expect(landed).toMatchObject({
      successful: true,
      ledger: 6416168,
      applicationOrder: 69,
      call: { functionName: "approve_and_release_milestones" },
    })
    expect(vi.mocked(http.get).mock.calls[0]?.[0]).toBe(
      `https://horizon-testnet.stellar.org/transactions/${horizonRelease.hash}`
    )
  })

  it("throws while neither shows it, or when RPC is down: not yet", async () => {
    vi.mocked(http.post).mockResolvedValueOnce(notFound)
    vi.mocked(http.get).mockRejectedValueOnce(
      new HttpError("x", { kind: "not_found", status: 404 })
    )
    await expect(readLandedInvocation("ab")).rejects.toThrow()

    vi.mocked(http.post).mockRejectedValueOnce(
      new HttpError("x", { kind: "network", status: null })
    )
    await expect(readLandedInvocation("ab")).rejects.toThrow()
  })
})

import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk"
import { describe, expect, it } from "vitest"

import markPaid from "./fixtures/rpc-transaction-mark-paid.json"
import release from "./fixtures/rpc-transaction-release.json"
import {
  inspectSignedXdr,
  type NetworkSighting,
  readBuiltXdr,
  readInvocation,
  resolveFate,
} from "./stellar-transaction"

/** A real testnet transaction (the USDC trustline of a platform wallet, ledger 6415793): public data. */
const REAL = {
  xdr: "AAAAAgAAAAB/OFuFDJtcoti3WfG/ufJmWd7/M6zaGZ5KYfxfrNO0ZgAAAGQAYeWuAAAAAQAAAAEAAAAAAAAAAAAAAABrLN58AAAAAAAAAAEAAAAAAAAABgAAAAFVU0RDAAAAAEI+fQXy7K+/7BkrIVo/G+lq7bjY5wJUq+NBPgIH3layf/////////8AAAAAAAAAAazTtGYAAABA8P56GQ03ri5VMaZMVFbPzBmdrWX/igm7WBGjwngIlnkS4zc9zfEcHiWj2zDscXeEMa7O7MohkAjJLjZ5A6u4DA==",
  txHash: "d5423b6258b1c78a3e8d19f7a18dc99dc491c854f875274fd13c46449f9fbb43",
  signerAddress: "GB7TQW4FBSNVZIWYW5M7DP5Z6JTFTXX7GOWNUGM6JJQ7YX5M2O2GNXEU",
  expiresAt: new Date(1798102652 * 1000),
}
const BEFORE = new Date(REAL.expiresAt.getTime() - 60_000)
const USDC = new Asset(
  "USDC",
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
)

function build(source: Keypair, { fee = BASE_FEE, timeout = 300 } = {}) {
  return new TransactionBuilder(new Account(source.publicKey(), "41"), {
    fee,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .setTimeout(timeout)
    .build()
}

function expectedOf(transaction: ReturnType<typeof build>, signer: Keypair) {
  return {
    txHash: transaction.hash().toString("hex"),
    signerAddress: signer.publicKey(),
  }
}

describe("inspectSignedXdr", () => {
  it("accepts a real signed transaction that matches what was built", () => {
    expect(inspectSignedXdr(REAL.xdr, REAL, BEFORE)).toEqual({
      txHash: REAL.txHash,
      source: REAL.signerAddress,
      expiresAt: REAL.expiresAt,
    })
  })

  it("refuses it once maxTime has passed", () => {
    expect(inspectSignedXdr(REAL.xdr, REAL, REAL.expiresAt)).toEqual({
      problem: "EXPIRED",
    })
  })

  it.each(["", "not an xdr", "AAAAAgAAAABzZWxsZXIg"])(
    "refuses %j as unparsable",
    (xdr) => {
      expect(inspectSignedXdr(xdr, REAL, BEFORE)).toEqual({
        problem: "UNPARSABLE",
      })
    }
  )

  it("refuses a transaction without an upper time bound", () => {
    const seller = Keypair.random()
    const transaction = build(seller, { timeout: 0 })
    transaction.sign(seller)

    expect(
      inspectSignedXdr(
        transaction.toXDR(),
        expectedOf(transaction, seller),
        BEFORE
      )
    ).toEqual({ problem: "UNPARSABLE" })
  })

  it("refuses a fee-bump around the right transaction", () => {
    const seller = Keypair.random()
    const inner = build(seller)
    inner.sign(seller)
    const bump = TransactionBuilder.buildFeeBumpTransaction(
      seller,
      "1000",
      inner,
      Networks.TESTNET
    )
    bump.sign(seller)

    expect(
      inspectSignedXdr(bump.toXDR(), expectedOf(inner, seller), BEFORE)
    ).toEqual({ problem: "FEE_BUMP" })
  })

  it("refuses an altered transaction, and the transaction of another order", () => {
    const seller = Keypair.random()
    const built = build(seller)
    const altered = build(seller, { fee: "1000" })
    altered.sign(seller)

    expect(
      inspectSignedXdr(altered.toXDR(), expectedOf(built, seller), BEFORE)
    ).toEqual({ problem: "HASH_MISMATCH" })
    expect(
      inspectSignedXdr(REAL.xdr, { ...REAL, txHash: "0".repeat(64) }, BEFORE)
    ).toEqual({ problem: "HASH_MISMATCH" })
  })

  it("refuses a source that is not the expected signer", () => {
    expect(
      inspectSignedXdr(
        REAL.xdr,
        { ...REAL, signerAddress: Keypair.random().publicKey() },
        BEFORE
      )
    ).toEqual({ problem: "SOURCE_MISMATCH" })
  })

  it("refuses a missing signature, another signer's, or a forged one", () => {
    const seller = Keypair.random()
    const unsigned = build(seller)
    const expected = expectedOf(unsigned, seller)
    expect(inspectSignedXdr(unsigned.toXDR(), expected, BEFORE)).toEqual({
      problem: "NOT_SIGNED",
    })

    const byOther = build(seller)
    byOther.sign(Keypair.random())
    expect(inspectSignedXdr(byOther.toXDR(), expected, BEFORE)).toEqual({
      problem: "NOT_SIGNED",
    })

    // The right hint, with bytes that are not a signature of this hash.
    const forged = TransactionBuilder.fromXDR(REAL.xdr, Networks.TESTNET)
    forged.signatures[0].signature().fill(7)
    expect(inspectSignedXdr(forged.toXDR(), REAL, BEFORE)).toEqual({
      problem: "NOT_SIGNED",
    })
  })
})

describe("readBuiltXdr", () => {
  it("reads hash, source and expiry, or nothing", () => {
    const seller = Keypair.random()
    const transaction = build(seller)

    expect(readBuiltXdr(transaction.toXDR())).toEqual({
      txHash: transaction.hash().toString("hex"),
      source: seller.publicKey(),
      expiresAt: new Date(Number(transaction.timeBounds?.maxTime) * 1000),
    })
    expect(readBuiltXdr("nope")).toBeNull()
  })
})

describe("resolveFate", () => {
  const expiresAt = new Date("2025-06-01T10:05:00.000Z")
  const since = new Date("2025-06-01T10:00:00.000Z")
  const window = { expiresAt, since }
  const at = (iso: string) => new Date(iso)

  function rpc(overrides: Partial<NetworkSighting & { source: "rpc" }>) {
    return {
      source: "rpc",
      status: "NOT_FOUND",
      ledger: null,
      closedAt: null,
      latestLedgerCloseTime: at("2025-06-01T10:05:05.000Z"),
      oldestLedgerCloseTime: at("2025-05-25T10:00:00.000Z"),
      ...overrides,
    } as const
  }

  it("lands on SUCCESS, with its ledger and close time", () => {
    const closedAt = at("2025-06-01T10:01:00.000Z")
    expect(
      resolveFate(rpc({ status: "SUCCESS", ledger: 7, closedAt }), window)
    ).toEqual({ fate: "landed", ledger: 7, closedAt })
  })

  it("fails on FAILED", () => {
    expect(resolveFate(rpc({ status: "FAILED", ledger: 7 }), window)).toEqual({
      fate: "failed",
      ledger: 7,
    })
  })

  it("expires when the node closed a ledger after maxTime and covers the window", () => {
    expect(resolveFate(rpc({}), window)).toEqual({ fate: "expired" })
  })

  it("stays pending when the clock is past maxTime but the node is behind it", () => {
    // Our clock (today) is long past `expiresAt`; only the node decides.
    expect(
      resolveFate(
        rpc({ latestLedgerCloseTime: at("2025-06-01T10:04:59.000Z") }),
        window
      )
    ).toEqual({ fate: "pending" })
    expect(
      resolveFate(rpc({ latestLedgerCloseTime: expiresAt }), window)
    ).toEqual({ fate: "pending" })
  })

  it("stays pending when the window of the node starts after it could have landed", () => {
    expect(
      resolveFate(
        rpc({ oldestLedgerCloseTime: at("2025-06-01T10:00:01.000Z") }),
        window
      )
    ).toEqual({ fate: "pending" })
  })

  it("outside retention, follows Horizon", () => {
    const closedAt = at("2025-06-01T10:01:00.000Z")
    const horizon = (found: unknown, latest = "2025-06-10T00:00:00.000Z") =>
      ({
        source: "horizon",
        found,
        latestLedgerCloseTime: at(latest),
      }) as NetworkSighting

    expect(
      resolveFate(horizon({ successful: true, ledger: 7, closedAt }), window)
    ).toEqual({ fate: "landed", ledger: 7, closedAt })
    expect(
      resolveFate(horizon({ successful: false, ledger: 7, closedAt }), window)
    ).toEqual({ fate: "failed", ledger: 7 })
    expect(resolveFate(horizon(null), window)).toEqual({ fate: "expired" })
    expect(
      resolveFate(horizon(null, "2025-06-01T10:04:00.000Z"), window)
    ).toEqual({ fate: "pending" })
  })
})

describe("readInvocation (F-05 verifiers)", () => {
  it("decodes the T014 testnet notice: change_milestone_status by the buyer", () => {
    expect(readInvocation(markPaid.result.envelopeXdr)).toEqual({
      source: "GCE436RDOFJHMKWMOH3O5BVQH4VAPAJZNQXVJUAK5LXJJDGSJ2AUZD6M",
      contractId: "CCI5HXLZMFX4E5EMODHAZVKL7E4UXIXVFJ7PFFKACQZTIYEJ45YLZC65",
      functionName: "change_milestone_status",
      args: [
        [
          {
            milestone_index: 0,
            new_evidence: "e2e",
            new_status: "payment_marked",
          },
        ],
        "GCE436RDOFJHMKWMOH3O5BVQH4VAPAJZNQXVJUAK5LXJJDGSJ2AUZD6M",
      ],
    })
  })

  it("decodes the T008 testnet release: approve_and_release_milestones [0] by the seller", () => {
    expect(readInvocation(release.result.envelopeXdr)).toEqual({
      source: "GDZSKLQBZ7MU3VOBM4HQ6KXLNCYL7DGF3GYES4CZ2W3BKHZGPK4V576H",
      contractId: "CDSLTSYKNNIKMX67VZNAVRLTRBCTTJ5NP6KHPLKPNCRPTKK2RCSVPDM3",
      functionName: "approve_and_release_milestones",
      args: [
        "GDZSKLQBZ7MU3VOBM4HQ6KXLNCYL7DGF3GYES4CZ2W3BKHZGPK4V576H",
        "GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF",
        [0],
      ],
    })
  })

  it("is null for anything but one contract call", () => {
    expect(readInvocation(REAL.xdr)).toBeNull()
    expect(readInvocation(build(Keypair.random()).toXDR())).toBeNull()
    expect(readInvocation("not an envelope")).toBeNull()
  })
})

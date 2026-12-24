// pnpm wallets:create: the platform wallets of docs/engineering/escrow-integration.md §2, on testnet only.
// The env lines go to stdout, once; everything else goes to stderr. It writes no file.
// Runs with plain `node` (type stripping), so it imports packages only.
import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { parseEnv } from "node:util"

import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk"

const HORIZON_URL = "https://horizon-testnet.stellar.org"
const FRIENDBOT_URL = "https://friendbot.stellar.org"
const TIMEOUT_MS = 30_000

export interface WalletsNetwork {
  /** Creates the account with testnet XLM. */
  fund(address: string): Promise<void>
  /** Returns the hash of the transaction. */
  addTrustline(wallet: Keypair, asset: Asset): Promise<string>
}

export interface WalletsOutput {
  /** The env lines: stdout. */
  line(text: string): void
  /** Everything else: stderr. Never a secret. */
  note(text: string): void
}

/** Returns false when it refuses to run. */
export async function createWallets(
  settings: NodeJS.Dict<string>,
  network: WalletsNetwork,
  out: WalletsOutput
): Promise<boolean> {
  if (settings.NEXT_PUBLIC_STELLAR_NETWORK !== "testnet") {
    out.note(
      "Refused: the platform wallets are created only on testnet. Set NEXT_PUBLIC_STELLAR_NETWORK=testnet in .env."
    )
    return false
  }
  const { ESCROW_ASSET_CODE: code, ESCROW_ASSET_ISSUER: issuer } = settings
  if (!code || !issuer) {
    out.note(
      "Refused: set ESCROW_ASSET_CODE and ESCROW_ASSET_ISSUER in .env first."
    )
    return false
  }
  const asset = new Asset(code, issuer)

  const platform = Keypair.random()
  const settlementResolver = Keypair.random()
  const admin = Keypair.random()
  const wallets: [string, Keypair][] = [
    ["Platform wallet", platform],
    ["Settlement resolver", settlementResolver],
    ["Admin", admin],
  ]
  for (const [name, wallet] of wallets) {
    await network.fund(wallet.publicKey())
    out.note(`${name}: ${wallet.publicKey()} (funded)`)
  }
  const hash = await network.addTrustline(platform, asset)
  out.note(`${code} trustline of the platform wallet: ${hash}`)

  out.line(`PLATFORM_WALLET_SECRET_KEY=${platform.secret()}`)
  out.line(`SETTLEMENT_RESOLVER_SECRET_KEY=${settlementResolver.secret()}`)
  out.line(`ESCROW_ADMIN_ADDRESS=${admin.publicKey()}`)
  out.line("# Admin secret key: keep it offline. Never in .env or on a server.")
  out.line(`# ESCROW_ADMIN_SECRET_KEY=${admin.secret()}`)

  out.note(
    "Done. Copy the first three lines to .env. Store the admin secret key offline (a password manager or paper) and delete it from wherever it was printed: the app never needs it. These lines are not shown again."
  )
  return true
}

const testnet: WalletsNetwork = {
  async fund(address) {
    const url = `${FRIENDBOT_URL}/?addr=${encodeURIComponent(address)}`
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`Friendbot answered ${response.status}`)
  },

  async addTrustline(wallet, asset) {
    const server = new Horizon.Server(HORIZON_URL)
    const account = await server.loadAccount(wallet.publicKey())
    const transaction = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.changeTrust({ asset }))
      .setTimeout(TIMEOUT_MS / 1000)
      .build()
    transaction.sign(wallet)
    const { hash } = await server.submitTransaction(transaction)
    return hash
  },
}

async function main(): Promise<void> {
  // The settings of the app, from .env only: without one it refuses.
  const settings = existsSync(".env")
    ? parseEnv(readFileSync(".env", "utf8"))
    : {}
  const done = await createWallets(settings, testnet, {
    line: (text) => process.stdout.write(`${text}\n`),
    note: (text) => process.stderr.write(`${text}\n`),
  })
  if (!done) process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    // The message only: never an object that could carry a key.
    const message = error instanceof Error ? error.message : "unknown error"
    process.stderr.write(`Failed: ${message}\n`)
    process.exitCode = 1
  })
}

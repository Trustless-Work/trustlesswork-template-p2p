const EXPLORER_URL = "https://stellar.expert/explorer/testnet"
const VISIBLE_CHARACTERS = 4

export function shortenAddress(address: string): string {
  return `${address.slice(0, VISIBLE_CHARACTERS)}…${address.slice(-VISIBLE_CHARACTERS)}`
}

export function transactionUrl(hash: string): string {
  return `${EXPLORER_URL}/tx/${hash}`
}

export function accountUrl(address: string): string {
  return `${EXPLORER_URL}/account/${address}`
}

export function contractUrl(contractId: string): string {
  return `${EXPLORER_URL}/contract/${contractId}`
}

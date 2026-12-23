const VAULT = "https://vault.cavos.xyz"

/** What the wallet needs (CV-18), plus friendbot for the testnet XLM. */
const CONNECT_ORIGINS = [
  "https://cavos.xyz",
  VAULT,
  "https://enclave.cavos.xyz",
  "https://horizon-testnet.stellar.org",
  "https://soroban-testnet.stellar.org",
  "https://tuf-repo-cdn.sigstore.dev",
  "https://friendbot.stellar.org",
]

/** The wallet kit preloads the logo of the Cavos app from here. */
const CAVOS_IMAGES = "https://iptkkciwewzpmzfhkpqf.supabase.co"

interface CspOptions {
  /** The development server needs `eval` and a socket. */
  readonly isDevelopment: boolean
  readonly isHttps: boolean
}

/** One policy for all pages. Scripts allow inline because nonces would make the landing dynamic. */
export function buildCsp({ isDevelopment, isHttps }: CspOptions): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${CAVOS_IMAGES}`,
    "font-src 'self'",
    `connect-src 'self' ${CONNECT_ORIGINS.join(" ")}${isDevelopment ? " ws:" : ""}`,
    `frame-src ${VAULT}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isHttps ? ["upgrade-insecure-requests"] : []),
  ]

  return directives.join("; ")
}

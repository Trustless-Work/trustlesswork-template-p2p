import type { ReactNode } from "react"
import { createElement } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { vi } from "vitest"

export const ADDRESS =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
export const ASSET = { code: "USDC", issuer: "GISSUER" }

const READY = {
  isDeploying: false,
  isReady: true,
  isUndeployed: false,
  needsDeviceApproval: false,
  hasPasskey: false,
  isNewAccount: false,
  recovery: { protected: false, methods: [] },
}

/** What `useWallet` returns, without Cavos. */
export function fakeCavos(overrides: Record<string, unknown> = {}) {
  return {
    wallet: null as unknown,
    walletStatus: READY,
    isLoading: false,
    authError: null as string | null,
    passkeySupported: false,
    clearAuthError: vi.fn(),
    login: vi.fn(async () => {}),
    logout: vi.fn(),
    sendOtp: vi.fn(async () => {}),
    verifyOtp: vi.fn(async () => {}),
    enrollPasskeyDefault: vi.fn(async () => {}),
    approveDeviceWithPasskey: vi.fn(async () => {}),
    ...overrides,
  }
}

export function fakeWallet(overrides: Record<string, unknown> = {}) {
  return {
    address: ADDRESS,
    status: "ready",
    create: vi.fn(async () => {}),
    addTrustline: vi.fn(async () => "trustline-hash"),
    signMessage: vi.fn(),
    ...overrides,
  }
}

export const status = (overrides: Partial<typeof READY>) => ({
  ...READY,
  ...overrides,
})

export function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children)
  }
}

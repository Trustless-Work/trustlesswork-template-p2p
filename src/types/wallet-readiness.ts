export interface EscrowAsset {
  readonly code: string
  readonly issuer: string
}

/** What the network says about an address. Read each time, never stored. */
export interface WalletReadiness {
  readonly exists: boolean
  /** Decimal strings, as Horizon returns them. */
  readonly xlm: string
  readonly hasTrustline: boolean
  readonly assetBalance: string
}

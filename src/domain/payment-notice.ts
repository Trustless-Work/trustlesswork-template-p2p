import {
  type ContractCall,
  type EscrowParties,
  isMarkPaidInvocation,
} from "./outside-action"

/** The opaque on-chain reference of a receipt (OD-T14, OD-B14): its id only, nothing of its content. */
export function noticeEvidence(evidenceId: string): string {
  return `p2p-evidence:${evidenceId}`
}

const UPDATE_FIELDS = "milestone_index,new_evidence,new_status"

/**
 * What Trustless Work built is exactly the buyer's notice for this escrow (FR-007): one
 * `change_milestone_status` of milestone 0 → `payment_marked`, sent and signed by the buyer, whose
 * evidence is `evidence` (null: none) and nothing else. Checked before the build is stored, so the
 * hash of a confirmed notice proves its operation (FR-009).
 */
export function isNoticeBuild(
  call: ContractCall | null,
  escrow: EscrowParties,
  evidence: string | null
): boolean {
  if (!call || !isMarkPaidInvocation({ successful: true, call }, escrow)) {
    return false
  }
  const [[update]] = call.args as [[Record<string, unknown>]]
  return (
    Object.keys(update).sort().join() === UPDATE_FIELDS &&
    update.new_evidence === evidence
  )
}

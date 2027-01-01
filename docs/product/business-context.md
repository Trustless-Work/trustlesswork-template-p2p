# P2P: Business Context

> **Status:** Canonical · **Version:** 1.5.0 · **Adopted:** 2026-12-23 · **Last Amended:** 2027-01-01
>
> Single source of truth for the P2P domain. Specs, plans, code and tests MUST conform to
> it (Constitution, principle VI). It changes only through an explicit edit approved by the
> product owner, with a version bump and an entry in the changelog at the end of this file.
>
> **Citation convention:** strict rules in §6 are cited as `BR-<nn>` (e.g. `BR-05` is rule 5),
> sections as `§<n>`, states by their code (e.g. `IN_CUSTODY`). Entities and actions live in
> [`domain-model.md`](domain-model.md), the custody mapping in
> [`escrow-integration.md`](../engineering/escrow-integration.md); open questions live in [`decisions.md`](decisions.md).

This document defines what a P2P is and what its main flow is. **MUST** and **MUST NOT** mark mandatory rules. If a proposal contradicts a rule, the proposal is wrong.

## 1. Concept

A P2P is a **direct exchange between two people**: one delivers an asset and the other delivers a payment. The asset is held **in custody** until the conditions to release it are met, so the parties do not need to trust each other.

The platform **connects the parties and enforces the rules**. It does not buy, does not sell and is not a counterparty.

### What a P2P is NOT

- A store where users buy from the platform.
- An exchange where the platform matches and executes without the parties dealing with each other.
- A system where the platform receives the payment and then passes it on to the seller.
- A deal where the buyer pays before the asset is in custody.

## 2. Roles

| Role | Responsibility |
| --- | --- |
| **Seller** | Deposits the asset into custody and confirms receipt of the payment. |
| **Buyer** | Sends the payment directly to the seller and receives the asset. |
| **Platform** | Publishes offers, creates orders, records states and enforces the rules. |
| **Arbiter** | Resolves disputes. May be the platform or a third party, and MUST NOT be a party to the order. |

Either party may publish the offer. The role is defined by who delivers the asset, not by who publishes.

## 3. Terms

- **Offer:** a listing with the conditions for an exchange (price, limits, payment methods, time window).
- **Order:** a specific deal between a buyer and a seller, created from an offer.
- **Custody:** the holding of the asset. It leaves custody only according to the rules in this document.
- **Payment:** happens outside custody, directly from the buyer to the seller.
- **Dispute:** a disagreement that stops the order until the arbiter decides.

## 4. Main flow

1. **Offer:** one party publishes its conditions.
2. **Order:** the other party accepts the offer. The conditions become fixed.
3. **Custody:** the seller deposits the asset. The platform verifies the deposit.
4. **Payment:** the buyer pays the seller directly, within the time window.
5. **Notice:** the buyer marks the order as paid.
6. **Confirmation:** the seller verifies that the payment arrived in their account.
7. **Release:** the asset leaves custody to the buyer. The order ends.

## 5. States

| State | Meaning | Can move to |
| --- | --- | --- |
| `CREATED` | Order accepted, no asset in custody yet | `IN_CUSTODY`, `CANCELLED` |
| `IN_CUSTODY` | Asset verified, waiting for payment | `PAYMENT_MARKED`, `CANCELLED`, `IN_DISPUTE` |
| `PAYMENT_MARKED` | The buyer states that they paid | `COMPLETED`, `IN_DISPUTE` |
| `IN_DISPUTE` | Waiting for the arbiter's decision | `COMPLETED`, `CANCELLED` |
| `COMPLETED` | Asset delivered to the buyer | Final state |
| `CANCELLED` | Order voided; if there was custody, the asset returned to the seller | Final state |

There MUST NOT be any transition outside this table.

## 6. Strict rules

### Custody and release

1. The buyer MUST NOT pay before the order is `IN_CUSTODY`.
2. Principal in custody has only two counterparty destinations: the buyer or the seller. Every settlement (release to the buyer or return to the seller) is net of the protocol and platform fees disclosed in the fixed order conditions. Funds in custody that no settlement pays (an excess above the order amount, or a deposit that reaches the escrow of a cancelled order) return to the seller, net of the same fees, when they are at least 0.01 of the asset and arrive no later than 7 days after the order is completed or cancelled; the seller MUST be told before depositing.
3. The asset MUST NOT be used or moved outside these rules by anyone, including the platform.
4. The asset is released to the buyer only by the seller's confirmation or by the arbiter's decision.
5. The buyer's payment notice is NOT proof of payment and MUST NOT release the asset.
6. Release is irreversible.

### Cancellation and time limits

7. The conditions of an order MUST NOT change after it is created.
8. Every waiting step MUST have a time limit. No time limit acts while an order is on hold for review by an operator.
9. If the time limit expires without a deposit or without a payment notice, the order is cancelled. From the payment time limit on, no party may open a dispute on that order.
10. The buyer may cancel before marking the payment, only after explicitly declaring they have not sent any money. A user with three orders that reached custody as buyer and were cancelled by them or by the payment time limit within 24 hours cannot be the buyer of a new order for the next 24 hours.
11. Either party may cancel in `CREATED` before a deposit (subject to rule 10 for the buyer); the seller MUST NOT unilaterally cancel an order that is already `IN_CUSTODY`.
12. After `PAYMENT_MARKED`, the order MUST NOT be cancelled or released automatically because of time. If the confirmation time limit expires, it moves to dispute.

### Disputes

13. Both parties MUST be able to open a dispute from `IN_CUSTODY` before the payment time limit expires, or from `PAYMENT_MARKED`.
14. While a dispute is open, the asset stays in custody and time limits do not move it.
15. The arbiter decides based on evidence: release to the buyer or return to the seller.

### Traceability

16. Every state change MUST be recorded with who made it and when.

---

## Changelog

| Version | Date | Change |
| --- | --- | --- |
| 1.5.0 | 2027-01-01 | Amended `BR-02`: the 0.01 minimum and 7-day watch also cover deposits on a cancelled order (`OD-B26`). Amended `BR-09` and `BR-13`: no dispute in `IN_CUSTODY` from the payment time limit on (`OD-B25`). Amended `BR-10`: a 24-hour pause for a buyer after three cancellations in custody (`OD-B24`). |
| 1.4.0 | 2026-12-25 | Amended `BR-02`: an excess returns automatically from 0.01 of the asset (`OD-B22`) and up to 7 days after the order is completed (`OD-B23`). |
| 1.3.0 | 2026-12-24 | Amended `BR-02`: the disclosed fees also apply to an excess returned to the seller, who is told before depositing (`OD-B17`). Amended `BR-08`: no time limit acts on an order on hold (`OD-B20`). |
| 1.2.0 | 2026-12-23 | Amended `BR-02`: disclosed fees apply to every settlement, including a return to the seller (`OD-B12`), because Trustless Work charges fees on dispute resolution too. |
| 1.1.0 | 2026-12-23 | Amended `BR-02` to allow disclosed protocol/platform fees on release (`OD-B05`); clarified `BR-10` explicit no-payment declaration (`OD-B04`) and `BR-11` seller cancellation in `CREATED` (`OD-B01`). |
| 1.0.0 | 2026-12-23 | Initial adoption. |

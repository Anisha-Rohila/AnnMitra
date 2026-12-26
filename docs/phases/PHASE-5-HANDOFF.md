# Phase 4 → Phase 5 handoff (2026-12-22; status updated 2026-12-26)

Status: **review only.** No Phase 5 code exists and none was written. Companion to
`PHASE-5-PLAN.md` (entry conditions and the decisions a Phase 5 ADR must make) and
`PHASE-4-PLAN.md` §41 (Phase 4 state). Every row names its evidence.

## 1. Ready

| What Phase 5 needs                                | Phase 4 provides                                                                 | Evidence                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| A donation record with location and use-by time   | `Donation` model; indexes `location 2dsphere`, `{ status, safeUntil }`           | `donation.model.js`; `donations.test.js`       |
| Donation routes in the real server                | Mounted by patch 7 (2026-12-22); auth on every route                             | `phase4-wiring.test.js`                        |
| Atomic conditional state changes                  | `cancel` and `expireOne`: filter on status in a transaction with the audit entry | concurrent-cancel and expiry/cancel race tests |
| Re-checking a donation against active rules (D13) | `checkDonationSafety` + active-rule lookup                                       | `foodSafetyRules.test.js`, `donations.test.js` |
| Exact API response shapes                         | Allowlisted `donationToJSON`; exact-field contract test                          | `donations.test.js` "API contract"             |
| Config keys for allocation and offers             | `allocation.*`, `offers.*`, `volunteerOffers.*` defined                          | `shared/src/systemConfig/definitions.js`       |

## 2. Ready with limitations

| Item                        | Limitation                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Real donations              | None can exist: no rule is active, so new posts get `SAFETY_RULE_MISSING` before admission; no submit path           |
| Expiry runner               | `expireOne` and `expiryRunner` tested with the real audit (D17 implemented 2026-12-24); the sweeper is **not built** |
| Donor export, orphan report | Service functions only, not mounted; report-only, no deletion                                                        |
| Donation photos             | Private `donation-photos` store; Cloudinary path never exercised against a real account; real phone photos untested  |
| Runtime                     | Verified locally on Node 22.24.0 and 26.15.1 (Windows); CI (ubuntu, Node 22) passes on `main`                        |
| Donor voice input           | Built and tested with a mocked Web Speech API (PHASE-4-PLAN §49.1); never tried on real browsers or devices          |
| Phase 4 copy                | In the i18n catalogue, English only; Hindi and Punjabi need reviewed drafts (ADR-0009)                               |

## 3. Blocked

| Item                                               | Blocked by                                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Any offer of real food                             | At least one active rule (item 4); declaration `2026-12-v1` set 2026-12-25 (item 5) |
| Offer timeouts and escalation (request-less state) | Phase 5 ADR: D17 allows only three system actions (PHASE-4-PLAN §47)                |
| New statuses (`offered`, `accepted`, …)            | Phase 5 ADR (extends `DONATION_TRANSITIONS`)                                        |
| Real-time updates                                  | Socket.IO dependency approval                                                       |

## 4. Requires owner approval

1. Legal review of the declaration `2026-12-v1` (set 2026-12-25 for the college project) before any pilot.
2. C2–C4 food-safety rules (each).
3. Separate owner decision: whether to enable the expiry sweeper. D17 (approved 2026-12-24) permits
   only the three system audit actions listed in PHASE-4-PLAN §47; it does not authorize enabling the
   sweeper.
4. Connecting Post food's submit to `createDonation`.
5. Retention periods; any deletion of orphan photos or donor data.
6. A Phase 5 phase document and ADR before any Phase 5 code.
7. Socket.IO as a dependency.

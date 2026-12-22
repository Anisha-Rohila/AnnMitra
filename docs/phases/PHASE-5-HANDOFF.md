# Phase 4 → Phase 5 handoff (2026-12-22)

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

| Item                        | Limitation                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Real donations              | None can exist: every post is refused (`DECLARATION_VERSION_INVALID`); Post food has no submit path                 |
| Expiry runner               | Built and tested, **not scheduled**; the Phase 1 audit service refuses request-less writes (D17 pending)            |
| Donor export, orphan report | Service functions only, not mounted; report-only, no deletion                                                       |
| Donation photos             | Private `donation-photos` store; Cloudinary path never exercised against a real account; real phone photos untested |
| Runtime                     | Verified on Node 22.24.0 and 26.15.1 locally (Windows); CI (ubuntu, Node 22) not run for this branch                |

## 3. Blocked

| Item                                               | Blocked by                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------- |
| Any offer of real food                             | Declaration (ADR-0015 §8 item 5), at least one active rule (item 4) |
| Offer timeouts and escalation (request-less state) | D17, or the Phase 5 ADR choosing an alternative (PHASE-4-PLAN §7.1) |
| New statuses (`offered`, `accepted`, …)            | Phase 5 ADR (extends `DONATION_TRANSITIONS`)                        |
| Real-time updates                                  | Socket.IO dependency approval                                       |

## 4. Requires owner approval

1. Declaration wording (legal review first).
2. C2–C4 food-safety rules (each).
3. D17 (request-less audit) or its alternative.
4. Connecting Post food's submit to `createDonation`.
5. Retention periods; any deletion of orphan photos or donor data.
6. A Phase 5 phase document and ADR before any Phase 5 code.
7. Socket.IO as a dependency.

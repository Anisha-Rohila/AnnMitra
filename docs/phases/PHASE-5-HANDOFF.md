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

> **Phase 4 snapshot, superseded.** This table records the state before ADR-0016. Its offer
> timeout, new-status and real-time rows are superseded by ADR-0016 decisions 5–7 (four new system
> actions, the donation stays `listed` while offers are tracked, 15-second polling with Socket.IO
> deferred). The ADR itself is still Proposed.

| Item                                               | Blocked by                                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Any offer of real food                             | At least one active rule (item 4); declaration `2026-12-v1` set 2026-12-25 (item 5) |
| Offer timeouts and escalation (request-less state) | Phase 5 ADR: D17 allows only three system actions (PHASE-4-PLAN §47)                |
| New statuses (`offered`, `accepted`, …)            | Phase 5 ADR (extends `DONATION_TRANSITIONS`)                                        |
| Real-time updates                                  | Socket.IO dependency approval                                                       |

## 4. Requires owner approval

1. Legal review of the declaration `2026-12-v1` (set 2026-12-25 for the college project) before any pilot.
2. C2–C4 food-safety rules (each): held by the owner on 2026-12-26 until the legal review and the
   Q8/Q10 rechecks; Q20 (individual donors' cold chain) is undecided.
3. Separate owner decision: whether to enable the expiry sweeper. D17 (approved 2026-12-24) permits
   only the three system audit actions listed in PHASE-4-PLAN §47; it does not authorize enabling the
   sweeper.
4. Connecting Post food's submit to `createDonation`.
5. Retention periods; any deletion of orphan photos or donor data.
6. A Phase 5 phase document and ADR before any Phase 5 code.
7. The food-routing direction confirmed on 2026-12-26 (People → Animals for human-safe food only →
   Soil → Appropriate disposal; not implemented). Owner decision 2026-12-26: Animals, Soil and
   Disposal are Phase 7 (PHASE-5-PLAN §14.1); their decisions (§13.7) go to the Phase 7 ADR.
8. Socket.IO as a dependency: deferred by owner decision 2026-12-26; Phase 5 uses 15-second
   polling (PHASE-5-PLAN §14.1). The safety-recheck outcome was decided the same day (§14.4); the
   Phase 5 design was drafted as ADR-0016 on 2026-12-26 and accepted by the owner on 2026-12-27;
   its remaining open item is in ADR-0016 §12.
9. Phase 5 owner decisions recorded 2026-12-26 in ADR-0016 §2 (decisions 14–24; the ADR was
   then still Proposed and was accepted on 2026-12-27):
   - **No eligible NGO:** the donation becomes `unallocated` (`no_eligible_ngo`), not left
     `listed` for retry; the re-check, `safeUntil` and audit prerequisites are unchanged.
   - **Donor cancel:** allowed from `listed`, `review_required` and `unallocated`; never directly
     from `accepted`. The admin release or cancellation workflow for `accepted` donations is
     deferred to Phase 6 and must be designed before pilot authorisation (decision 22).
   - **Expiry:** `unallocated` donations and `accepted` donations awaiting handoff expire at
     `safeUntil`; food already handed over (Phase 6) is not recalled by expiry.
   - **`donation.recheck_failed`:** two contexts, the same action: allocator `ip: 'system'` with
     no actor; accept request with the accepting user and real IP. The system-IP allowlist is not
     broadened. A third system context, the offer timeout (`trigger: 'offer_timeout'`), was
     approved 2026-12-27 (ADR-0016 decision 25): a timeout re-checks first, and a failure holds the
     donation and closes the offer as `closed_safety_review` instead of recording an NGO lapse.

   - **Scoring (18):** N = 0.5 without history; R = 0.5 for all; scores admin-only; volunteer
     offers in Phase 6.
   - **Rounds and exclusions (19–20):** relist increments `allocationRound`; attempts per round;
     `declined`/`expired` organisations excluded in every round; a `closed_safety_review`
     closure does not exclude.
   - **Decline reasons (21):** six reasons; note required for `other` and `quality_concern`
     (≤ 500); optional admin list; no routing effect.
   - **Admin on `unallocated` (23):** view only. **Accepted offer on expiry (24):** stays
     `accepted` as history.

   Still open (ADR-0016 §12): scheduling of any allocator, timeout or expiry job (item 8).
   ADR-0016, with its proposed design choices, was formally accepted by the owner on 2026-12-27.

10. Phase 5 implementation (uncommitted, 2026-12-27; ADR-0016 §14): implemented and tested, with
    the allocator, offer timeout and expiry **callable only** (tests, and the manual one-shot
    `npm run allocation:run -w server -- <task>`, refused when `NODE_ENV=production`). Not
    scheduled; posting closed; no rule active; no pilot or production authorisation.

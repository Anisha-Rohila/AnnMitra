# Phase 5 preparation: allocation, offers, timeouts, notifications

Status: **Preparation only (2026-12-21). Not approved; no Phase 5 code exists.** Scope:
ARCHITECTURE §4 (smart allocation), §5 (reliability events from offers), §13 row 5. Phase 5
needs its own phase document and ADR before any code; this plan lists what that must decide and
what Phase 4 already provides.

## 1. Entry conditions (from Phase 4)

| Needed by Phase 5                                              | State today                                                            | Blocker                                            |
| -------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------- |
| `Donation` model, `location 2dsphere`, `{ status, safeUntil }` | Built and tested; routes mounted 2026-12-22 (patch 7), posting refused | — (patches 2 and 7 applied 2026-12-22)             |
| Real donations in a deployed environment                       | None possible                                                          | ADR-0015 §8 items 4, 5 (`sharp` done; Q12 decided) |
| `listed → expired` so expired food is never offered            | Read side and runner built; write side missing                         | ADR-0015 D17 (item 8)                              |
| Request-less audit (offer timeouts, escalation)                | Not allowed by the Phase 1 audit service                               | D17 or a Phase 5 decision (PHASE-4-PLAN §7.1)      |
| Re-check against active rules before each offer (D13)          | `checkDonationSafety` + `activeRules()` exist                          | —                                                  |
| Atomic conditional transitions                                 | Pattern in `donation.service.js` `cancel` (filter on status)           | —                                                  |
| Config keys `allocation.*`, `offers.*`, `volunteerOffers.*`    | Defined in `shared/src/systemConfig/definitions.js`                    | —                                                  |
| Socket.IO                                                      | Not installed (server or client)                                       | Dependency approval                                |

Phase 5 should not start until the D17 question is answered, because both donation expiry and
offer timeouts change state without an HTTP request.

## 2. Decisions the Phase 5 ADR must make

1. Request-less audit (if D17 is rejected): which alternative in PHASE-4-PLAN §7.1.
2. New donation statuses (`offered`, `accepted`, …) and the extended `DONATION_TRANSITIONS`.
3. Offer timeout handling and its reliability event (ARCHITECTURE §5: Δ 0, recorded).
4. Socket.IO: dependency, handshake auth with the access JWT, rooms, reconnection.
5. How "Need" (N) is computed when an NGO has no history (cold start).
6. Whether the animal tier stays disabled (ADR-0007: needs an active vet-approved rule).

## 3. Data contracts (from ARCHITECTURE §8, to be confirmed)

- `Offer { donation, tier, recipientType, recipientUser | recipientOrg, score,
factors { D, C, U, R, N }, rank, attempt, status, expiresAt, respondedAt }`; indexes
  `{ status, expiresAt }`, `{ donation }`, and a partial unique index allowing one open offer per
  donation (proposed, so a race cannot open two).
- `ReliabilityEvent` (append-only) for accept, decline, timeout.
- `Donation` gains `currentTier`, `matchedOrg` (named in ARCHITECTURE §8, unset in Phase 4).

## 4. Implementation order (proposed)

1. Pure scoring in `shared/`: `score(factors, weights)`, `feasibility(T_safe, T_eta, T_buffer)`,
   distance factor, need normalisation, ordering by remaining safe time. No I/O.
2. Candidate query: verified NGOs by `$geoNear` within `allocation.initialRadiusKm`, filtered by
   diet, tier and capacity; recompute feasibility before every attempt.
3. Offer model and service: create rank 1, accept in a transaction with conditional updates
   (`{ _id, status: 'open', expiresAt: { $gt: now } }` wrapped in `mongoose.trusted`),
   decline, timeout → next rank, tier exhaustion.
4. Sweeper job for offer timeouts (depends on §2.1).
5. Socket.IO notifications (depends on §2.4).
6. Client: NGO offer inbox, accept/decline, countdown (reuse `Countdown.jsx`).

## 5. Test strategy

- Unit: scoring weights sum, factor bounds [0, 1], feasibility clamp, ordering ties, need
  normalisation with one candidate and with all-equal values.
- Integration (in-memory replica set): two NGOs accept at once → one wins; accept after
  `expiresAt` → 409; timeout moves to rank 2 exactly once with two sweepers; donation expiring
  while an offer is open; rule deactivated between offers (D13) → no further offers.
- Security: an NGO cannot read or accept another NGO's offer (404); a donor cannot see candidate
  scores; Socket.IO rejects an expired or revoked token.
- Known traps from Phase 4: the Phase 0 `sanitizeFilter` rejects query operators unless wrapped
  in `mongoose.trusted`; transactions need a replica set.

## 6. Dependency map (verified against the code, 2026-12-21)

| Scoring input (ARCHITECTURE §4.2) | Source today                                                                                                     | Gap                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| D distance, candidate radius      | `Organization.location` with a `2dsphere` index; `allocation.initialRadiusKm` (10)                               | —                                                                                              |
| C capacity                        | `Organization.dailyCapacityServings` (optional)                                                                  | "Remaining today" needs servings accepted today (from Offers); a missing capacity needs a rule |
| U feasibility                     | `Donation.safeUntil`; `feasibility.avgSpeedKmh` (20), `feasibility.handlingBufferMinutes` (15), both provisional | Provisional values need owner confirmation                                                     |
| R reliability                     | **None.** `reliability.*` keys are marked `usedFromPhase: 6`; no score field on `User`/`Organization`            | Decide a neutral R (e.g. 0.5) for Phase 5, or move reliability fields into Phase 5 (decision)  |
| N need                            | `Organization.beneficiaryCount` (optional); servings received in 7 days needs accepted Offers                    | Cold start and missing `beneficiaryCount` (decision §2.5)                                      |
| Hard filters                      | `verification.status`, `User.standing`, `acceptsTiers`, `dietaryAccepts`; index `{ type, verification.status }`  | "Paused" state is a Phase 6 reliability concept; Phase 5 can only filter `standing`            |
| Weights                           | `allocation.weights` (validated to sum to 1)                                                                     | —                                                                                              |
| Attempts and timeouts             | `offers.timeoutMinutes` (5), `offers.maxAttemptsPerTier` (3)                                                     | —                                                                                              |
| Donation states                   | `DONATION_TRANSITIONS`: `listed → cancelled / expired` only                                                      | New states and transitions (decision §2.2); cancel must then also close an open offer          |

## 7. Additional decisions found while mapping (for the Phase 5 ADR)

7. Reliability in Phase 5: neutral constant or real scores (see §6, R).
8. Interaction between donor cancel and an open or accepted offer: is cancel still allowed after
   acceptance, and which audit and reliability events does it write?
9. Notification transport when Socket.IO is down: the `Notification` collection (ARCHITECTURE §8)
   as the durable record, sockets only as a push; polling fallback interval.
10. Which roles see offer scores and factors (proposal: admins only; NGOs see their own offer, not
    the factors or other candidates).
11. Audit actions for offers (`offer.created`, `offer.accepted`, `offer.declined`,
    `offer.expired`) — new Phase 1 audit constants, with the same request-less issue as D17.

## 8. Contracts Phase 4 already fixes (Phase 5 must keep them)

- A donation is offered only while `status` is `listed` and `safeUntil > now`; every offer
  re-runs `checkDonationSafety` with the active rules (D13) and stops if no rule applies.
- No API ever returns photo storage keys, declaration IPs or the idempotency fingerprint.
- Rule changes are audited with real actor and IP; any request-less write needs an approved
  audit design first.
- Conditional updates filter on the current state (as in `cancel`), so two writers cannot both
  succeed; query operators go through `mongoose.trusted`.

## 9. Technical design (proposal; every choice marked "decision" needs the Phase 5 ADR)

### 9.1 Donation states (extends `DONATION_TRANSITIONS`; decision §2.2)

> **Superseded (2026-12-26):** owner decision 6 chose option (b); see ADR-0016 §4 for the
> Phase 5 statuses (`listed`, `accepted`, `review_required`, `unallocated`). Kept as history.

> **Conditional on decision C1 (§11).** This table is option (a). Under the recommended option
> (b) the donation stays `listed` while offered, `offering` is not added, and the open offer is
> tracked only on `Offer`; Phase 4 `cancel`, `expiryFilter` and `expireOne` then need no change,
> but cancel and expiry must also close the open offer in their transaction.

| From                 | To            | Trigger                                                     |
| -------------------- | ------------- | ----------------------------------------------------------- |
| `listed`             | `offering`    | Allocator creates the first offer                           |
| `offering`           | `listed`      | Tier exhausted, next tier not yet offered (internal)        |
| `offering`           | `accepted`    | A recipient accepts the open offer                          |
| `listed`, `offering` | `cancelled`   | Donor cancel (closes any open offer)                        |
| `listed`, `offering` | `expired`     | `safeUntil` passed (closes any open offer; D17)             |
| `offering`           | `unallocated` | All tiers exhausted (terminal; admin may relist — decision) |

`accepted` hands over to Phase 6 (pickup). Every transition is a conditional update on the
current status, as `cancel` and `expireOne` already do.

### 9.2 `Offer` model (ARCHITECTURE §11)

```
donation      ObjectId, required, ref Donation
tier          'human' | 'animal' | 'soil'
recipientType 'organization'
recipientOrg  ObjectId, required
score         Number 0–1
factors       { D, C, U, R, N } each 0–1 (admin-only in responses — decision §7.10)
rank          Integer ≥ 1 within the attempt
attempt       Integer 1..offers.maxAttemptsPerTier
status        'open' | 'accepted' | 'declined' | 'expired' | 'withdrawn'
expiresAt     Date (now + offers.timeoutMinutes)
respondedAt   Date
```

Indexes: `{ status: 1, expiresAt: 1 }` (timeout sweep), `{ donation: 1, createdAt: -1 }`,
`{ recipientOrg: 1, status: 1 }` (inbox), and a **partial unique** index
`{ donation: 1 }` where `status: 'open'` — at most one open offer per donation, enforced by the
database, not by code.

### 9.3 API contracts (all behind `authenticate`; none exists yet)

| Method and path               | Role                | Result                                                          |
| ----------------------------- | ------------------- | --------------------------------------------------------------- |
| `GET /offers/inbox`           | NGO / partner owner | Open offers for the caller's organisation, soonest expiry first |
| `POST /offers/:id/accept`     | NGO / partner owner | 200; 409 `OFFER_STATE_CONFLICT` if not open or expired          |
| `POST /offers/:id/decline`    | NGO / partner owner | 200 with optional reason; 409 as above                          |
| `GET /donations/:id/offers`   | Donor owner, admin  | Offer history; factors for admins only                          |
| `GET /admin/allocation/queue` | Admin               | Donations awaiting allocation, by remaining safe time           |

Ids parsed with `toObjectId` (404 for anything else); responses never include another
organisation's identity to a recipient; unknown body keys refused (strict schemas in
`shared/src/offers/`).

### 9.4 Allocation step (one donation; run by the allocator job — decision on scheduling)

> **Superseded in part (2026-12-26):** ADR-0016 §5.2 (no `offering` status, human tier only,
> exhaustion to `unallocated`, re-check failure to `review_required`).

1. Load the donation with `status ∈ { listed, offering }` and `safeUntil > now`; else stop.
2. Re-run `checkDonationSafety` with `activeRules()` (D13); if it fails, stop and record why.
3. Candidates: verified organisations of the tier within `allocation.initialRadiusKm`
   (`$geoNear` on the `2dsphere` index), passing hard filters; exclude organisations already
   offered this donation.
4. Score with `allocation.weights`; take the best; in one transaction: insert the `Offer`
   (partial unique index stops a second open offer), set the donation to `offering`, write the
   audit entry.
5. No candidate, or attempt > `offers.maxAttemptsPerTier`: move to the next tier, or
   `unallocated`.

### 9.5 Concurrency and failure handling

| Race / failure                   | Control                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| Two allocators on one donation   | Partial unique index on open offers; the loser gets a duplicate key and stops         |
| Accept vs. timeout               | Both update `{ _id, status: 'open', expiresAt > now }` / `≤ now`; exactly one matches |
| Accept vs. donor cancel / expiry | Cancel and expiry close the open offer in the same transaction; accept then gets 409  |
| Two recipients accept            | Only one open offer exists per donation                                               |
| Socket.IO down                   | `Notification` document is the record; the inbox endpoint works without sockets       |
| Allocator crash mid-step         | Transaction aborts; the next run starts from step 1 (idempotent by state)             |
| Timeout audit with no request    | Same D17 question (`offer.expired`)                                                   |

### 9.6 Test matrix (to write with Phase 5)

| Area          | Unit                                       | Integration (replica set)                                     | E2E                        |
| ------------- | ------------------------------------------ | ------------------------------------------------------------- | -------------------------- |
| Scoring       | Each factor's bounds; weights sum; ties    | —                                                             | —                          |
| Filters       | Unverified, suspended, diet, tier excluded | Geo radius with real `2dsphere`                               | —                          |
| Offers        | Transition table                           | One open offer; accept vs. timeout; accept vs. cancel; expiry | NGO accepts from the inbox |
| RBAC / IDOR   | —                                          | Other organisation's offer is 404; donor cannot accept        | —                          |
| Audit         | Entry shape                                | Every transition writes one entry in its transaction          | —                          |
| Notifications | —                                          | Record written even when the socket emit fails                | Accessible inbox (axe)     |

## 10. Further technical preparation (2026-12-21; proposal only, nothing implemented)

### 10.1 Reliability in Phase 5

`reliability.deltas` (`offerTimeout: 0`, `timelyDecline: 0`, `noShow: -8`, …),
`reliability.pauseThreshold` (60) and `reliability.pauseDays` (3) are marked `usedFromPhase: 6`.
Phase 5 offers only produce `timelyDecline` and `offerTimeout`, both 0 by default. Proposal:
Phase 5 writes **no** `ReliabilityEvent` and uses a neutral `R = 0.5` for every candidate
(decision §7.7); Phase 6 introduces the append-only `ReliabilityEvent` (`user`, `event`,
`delta`, `scoreAfter`, `ref`; index `{ user, createdAt }`) when pickups create real outcomes.

### 10.2 Offer timeouts

- Sweep every 30 s for `{ status: 'open', expiresAt ≤ now }` (index `{ status, expiresAt }`),
  same runner shape as `expiryRunner.js` (batching, overlap guard, per-item transaction,
  failure isolation, summary log `offer_timeout_run`).
- Each timeout: conditional update `open → expired`, then the next allocation attempt in the
  same transaction or the next allocator run (decision: inline vs. queued).
- Audit `offer.expired` has no request: same approval as D17 (`SYSTEM_ACTIONS`, PHASE-4-PLAN §19.3).
- Accept arriving after `expiresAt` but before the sweep: refused (accept filters
  `expiresAt > now`), so the sweep and accept never disagree.

### 10.3 Idempotency

- `POST /offers/:id/accept` and `/decline` are naturally idempotent on state: a repeat by the
  same organisation after success returns 200 with the current offer (no second audit entry);
  from another state, 409. No `Idempotency-Key` needed.
- Allocator steps are idempotent by state (§9.4) and the open-offer partial unique index.
- Notifications: unique `{ user, type, ref }` (partial, for offer notifications) so a retried
  emit after a crash cannot create a duplicate.

### 10.4 Socket.IO contract (decision §2.4: library approval)

> **Deferred (owner, 2026-12-26):** Phase 5 uses 15-second polling with id-only events and REST
> details (§14.1 decisions 7–8; ADR-0016 §10). This contract is kept for a later decision.

- Handshake: `auth: { token }` = the access JWT, verified with the Phase 1 verifier; refused if
  expired, suspended or unverified email. The socket joins only `user:<id>` and, for
  organisation owners, `org:<id>`. No client-chosen rooms.
- Server → client events only: `offer:new { offerId, expiresAt }`, `offer:closed { offerId,
status }`, `notification:new { id }`. Payloads carry ids, never donation details; the client
  fetches details over REST, which re-checks authorisation.
- Token expiry: the server disconnects at `exp`; the client reconnects after refreshing.
- Scale: one instance in the pilot; a Redis adapter only with a later decision.
- Fallback: the inbox and notification list work by REST polling (interval decision §7.9).

### 10.5 Notification model

`Notification { user, type, i18nKey, params, link, readAt, ref }` (ARCHITECTURE §11), index
`{ user, readAt }` plus the partial unique key above. `params` holds ids and display-safe values
only; translations come from i18n keys (English only until other locales are approved).

### 10.6 Phase 4 code Phase 5 will reuse

`toObjectId` (id parsing), `expiryRunner.js` (sweep pattern), `expireOne.js` (conditional
transition + audit in one transaction), `checkDonationSafety` + `activeRules()` (D13 re-check),
`canonicalJson`/`requestFingerprint` only if a Phase 5 endpoint needs key-based replay.

## 11. Contradictions with Phase 4 found in review, and ADR-ready choices

| #   | Contradiction                                                                                                                                              | Where                                                                               | Options (owner chooses)                                                                                                                                                             | Recommendation                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| C1  | §9.1 adds `offering`, but Phase 4 `cancel` and `expiryFilter` match `status: 'listed'` only, so an `offering` donation could never be cancelled or expired | `donation.service.js` `cancel`; `donation.domain.js` `expiryFilter`; `expireOne.js` | (a) extend both filters to `{ $in: ['listed', 'offering'] }` and close the open offer in the same transaction; (b) keep `listed` during offering and track offering only on `Offer` | (b): no Phase 4 contract changes, and "one open offer" already lives on `Offer` |
| C2  | `volunteerOffers.*` config exists, but §9 designs only organisation offers                                                                                 | `shared/src/systemConfig/definitions.js`                                            | (a) volunteer offers in Phase 5; (b) defer to Phase 6 with pickups                                                                                                                  | (b): volunteers carry food, which is Phase 6                                    |
| C3  | Scoring weight `R = 0.15` while §10.1 proposes a neutral R                                                                                                 | `allocation.weights`                                                                | (a) neutral 0.5 (R carries no information but weights stay valid); (b) set the R weight to 0 and renormalise for Phase 5                                                            | (a): no config change; document that R is inert until Phase 6                   |
| C4  | Offer timeouts need request-less audit entries, the same problem as D17                                                                                    | Phase 1 `recordAudit`                                                               | (a) decide D17 first and reuse its `SYSTEM_ACTIONS`; (b) a separate Phase 5 decision                                                                                                | (a): one mechanism                                                              |
| C5  | Socket events carry ids only (§10.4), while the inbox must show enough to decide quickly                                                                   | §10.4                                                                               | (a) REST fetch on every event; (b) include category, servings and remaining time in `offer:new`                                                                                     | (a): authorisation stays in REST; latency is one request                        |

Unresolved decisions for the Phase 5 ADR, in one list: §2 items 1–6, §7 items 7–11, C1–C5.
None is decided by this document.

## 12. Owner-decision register (consolidated; nothing here is approved)

> **Update (2026-12-26):** P1, P2 and P4 (and C1, C4, C5, §2.6) now have owner decisions,
> recorded in §14. P5, P7, P9 and P10 are decided by ADR-0016 decision 18 (N = 0.5 without
> history; R = 0.5 for all; scores admin-only; volunteer offers in Phase 6). P8 is decided by
> decisions 15 and 22: donor cancel from `listed`, `review_required` and `unallocated` only, and
> **no** admin release or cancellation of `accepted` donations in Phase 5 (deferred to Phase 6),
> which supersedes the P8 row's "after acceptance only by admin". The rows below keep their
> original recommendations as history.

§2, §7 and §11 overlap; this register merges them. "Blocks" means Phase 5 code cannot start that
part without the decision.

| ID  | Decision                                       | Recommendation                                                                                                               | Consequence                                                                                  | Depends on          | Blocks                        |
| --- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------- | ----------------------------- |
| P1  | Request-less audit (§2.1, §7.11, C4)           | Decide ADR-0015 D17 and reuse it for offer timeouts                                                                          | One mechanism; offer audit actions become Phase 1 constants                                  | Phase 4 D17         | Offer expiry, donation expiry |
| P2  | Donation state while offered (§2.2, C1)        | Keep `listed`; track the offer on `Offer`                                                                                    | No Phase 4 contract change; cancel and expiry must close the open offer in their transaction | —                   | Offer model                   |
| P3  | Offer timeout and its reliability event (§2.3) | Timeout recorded with Δ 0 (ARCHITECTURE §5)                                                                                  | No penalty until Phase 6 reliability                                                         | P1                  | Offer expiry                  |
| P4  | Socket.IO (§2.4, §7.9, C5)                     | Add it, JWT handshake, per-user rooms; ids only in events; `Notification` collection as the durable record; polling fallback | New dependency (approval); REST stays the source of truth                                    | Dependency approval | Real-time inbox               |
| P5  | Need (N) cold start (§2.5)                     | A fixed neutral value until history exists                                                                                   | Scores are less informative for new NGOs                                                     | —                   | Scoring                       |
| P6  | Animal tier (§2.6)                             | Stays disabled (ADR-0007)                                                                                                    | No animal offers in Phase 5                                                                  | Vet-approved rule   | Animal offers                 |
| P7  | Reliability factor R (§7.7, C3)                | Neutral 0.5; no config change                                                                                                | R inert until Phase 6                                                                        | —                   | Scoring                       |
| P8  | Cancel during an open or accepted offer (§7.8) | Allowed while open (closes the offer); after acceptance only by admin                                                        | Protects NGOs who have committed                                                             | P2                  | Cancel rules                  |
| P9  | Score visibility (§7.10)                       | Admins only; NGOs see their own offer                                                                                        | No factor leakage between NGOs                                                               | —                   | Offer API                     |
| P10 | Volunteer offers (C2)                          | Defer to Phase 6                                                                                                             | Phase 5 smaller                                                                              | —                   | —                             |

**Phase 5 cannot start** until Phase 4 patch 2 (real donations to offer) and P1, P2, P4 are
decided; P3, P5–P10 can be decided alongside the ADR.

> **Status update (2026-12-22, finding DOC3):** Phase 4 patch 2 was approved and applied on
> 2026-12-22, and patch 7 mounts the donation routes in `server.js` (PHASE-4-PLAN §40–41). Real
> donations still cannot exist (updated 2026-12-25): the declaration `2026-12-v1` is set (Q13, a
> college-project choice, not legal approval), but no cited food-safety rule is active (ADR-0015 §8
> item 4), so every new post is refused with `SAFETY_RULE_MISSING` on `items` before admission; a
> retry of an existing listing may replay or return 409. Phase 5 code can therefore be built and
> tested with test data once P1, P2 and P4 are decided, but it cannot run on real donations until
> posting opens.

## 13. Owner-confirmed food-routing direction and discovery (2026-12-26)

**Status: owner-confirmed product direction, not implemented functionality.** Nothing here
approves code, a rule, an animal tier, a partner type or a pilot, and nothing claims legal or
veterinary compliance. ADR-0007 (accepted 2026-12-20) stays in force until a Phase 5 ADR amends
it; ADR-0015 decisions (seven categories, P1 rejected, C1 withdrawn, C2–C4 held, Q20 undecided,
pilot blockers confirmed) are unchanged.

### 13.1 Confirmed requirements (owner, 2026-12-26)

Order: **People first → Animals as an alternative distribution channel → Soil → Appropriate
disposal** (REQUIREMENTS §2, corrected the same day).

1. **People:** human-safe food is first offered to people through NGOs and other appropriate
   recipients.
2. **Animals** is an alternative channel for food that **remains safe for people** but cannot
   reach them (NGO rejection, excess food, no available human recipient, logistics). NGO
   rejection does not mean the food is unsafe.
3. Beneficiaries include **street animals**, not only registered shelters. Possible partners:
   verified shelters, animal-care groups and responsible local feeders.
4. Before animal distribution, **independently re-verify** current food safety, storage, handling,
   time-temperature history and **species-specific suitability**. Vet-approved criteria govern
   eligibility. Human-safe does not mean suitable for every species.
5. **Never** route food that is unsafe for people to animals merely because an NGO rejected it.
6. **Soil:** food unsuitable for consumption may be composted only when independently confirmed
   compostable and free from relevant contamination.
7. **Appropriate disposal** for food unsuitable for every recovery route.

### 13.2 Documents corrected for consistency

- REQUIREMENTS §2 said "Food unsuitable for humans may go to animal shelters" under a vet rule,
  which contradicts requirement 2; rewritten to the confirmed direction.
- ARCHITECTURE §3's diagram routed "checklist failed / safe-until passed" food from HUMAN to
  ANIMAL; corrected so non-human-safe food skips the animal tier, with a disposal step.
- **Not changed (needs the Phase 5 ADR):** ADR-0007 limits the tier to "animal shelters" and has
  no disposal step; ADR-0003 and the code define only partner subtypes `animal_shelter` and
  `compost`. Both conflict with requirement 3 and must be amended by decision, not edited here.

### 13.3 Discovery: what exists today (verified in code)

| Area                      | Today                                                                                                                                                                                                                                                                                                               | Gap for the confirmed direction                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Donation lifecycle        | `listed → cancelled`, `listed → expired` (`expireOne`, not scheduled)                                                                                                                                                                                                                                               | No offering, acceptance, rejection, re-routing or final destination                                                  |
| Matching                  | None (no allocator, no `Offer`)                                                                                                                                                                                                                                                                                     | Whole human tier, then animal and soil tiers                                                                         |
| Roles and organisations   | Roles donor, ngo, volunteer, partner, admin; partner subtypes and org types `animal_shelter`, `compost` (plus `ngo`, `food_business`); admin verification (Phase 3)                                                                                                                                                 | No animal-care group, no individual feeder, no species served                                                        |
| Animal gate               | `animalTier.enabled` fixed `false` (`z.literal(false)`); ADR-0007 vet gate                                                                                                                                                                                                                                          | No `AnimalFoodRule` model, engine or admin page                                                                      |
| Data for safety re-checks | `storage` (`room_temperature`, `hot_held`, `refrigerated`, `frozen`), `preparedAt`, `safeUntil`, optional `temperatureC`, packaged label fields, `ingredientFlags` yes/no/unknown (meat, fish, egg, dairy, onion/garlic, chocolate, grapes/raisins, artificial sweetener, alcohol, caffeine, high salt/sugar/spice) | No time-temperature history after listing, no handling record, no condition checklist (Phase 6), no rejection reason |
| Human safety rules        | `FoodSafetyRule` (D16), fail-closed `checkDonationSafety`; no rule active                                                                                                                                                                                                                                           | Re-check before each tier; nothing to offer until posting opens                                                      |
| Traceability              | Append-only audit log; D17 allows only three system actions                                                                                                                                                                                                                                                         | No `WasteRoute`; tier changes by a job need a new audit decision                                                     |
| Rejection / unclaimed     | Donor cancel only                                                                                                                                                                                                                                                                                                   | NGO decline with structured reason; unclaimed escalation                                                             |

### 13.4 Proposed design (proposal; every item needs the Phase 5 ADR)

- **Routing decision, per donation, fail-closed:** at each step compute
  `humanSafe = active FoodSafetyRule passes AND safeUntil > now AND no failed checklist`.
  HUMAN only if `humanSafe`. ANIMAL only if `humanSafe` **and** the animal tier is enabled **and** a
  fresh re-check passes **and** an active vet-approved `AnimalFoodRule` for the recipient's species
  passes; unknown ingredient flags fail. SOIL only if confirmed compostable and contamination-free.
  Otherwise DISPOSAL. A food that becomes unsafe while waiting leaves the animal path at once.
- **Decline reasons (structured):** `excess`, `no_capacity`, `logistics`, `timing`,
  `quality_concern`, `other`. `quality_concern` marks the donation not human-safe pending admin
  review and **blocks the animal tier** (requirement 5); the others keep it eligible.
- **Data model (new):** `Offer` (§9.2, `tier` adds `'disposal'` — decision); `WasteRoute`
  (append-only: from, to, reason, decidedBy, rule + version, destination, kg, re-check result);
  `AnimalFoodRule` (ARCHITECTURE §8: species, allowed categories and storage, forbidden flags,
  max hours, vet name/registration/qualification, approvedAt, reviewBy, version, active);
  recipient fields `speciesServed[]`, `feedingLocation`, partner kind (decision: new partner
  subtypes such as `animal_care_group`, `animal_feeder`, and whether an individual can be one).
- **States (superseded 2026-12-26 for Phase 5 by ADR-0016 §4; the Phase 7 states are a
  proposal):** `listed → offering → accepted`, plus `rerouted` per tier
  and terminal `composted` / `disposed` / `unallocated`; every change conditional and audited.
- **Traceability:** donor → each offer → acceptance → pickup (Phase 6) → final destination
  recorded in `WasteRoute`, so every kilogram ends in exactly one recorded outcome.
- **UI/API:** NGO accept/decline with reason; partner offer inbox by species; admin pages for
  `AnimalFoodRule` (vet fields required) and for routing review; donor view of the outcome;
  `GET/POST /offers/:id/accept|decline`, `GET /admin/waste-routes`, `/admin/animal-food-rules`.

### 13.5 Testing and safety requirements (proposal)

- Property tests: no path reaches ANIMAL with `humanSafe = false`, `quality_concern`, an expired
  `safeUntil`, an unknown flag, a disabled tier, or no rule for the species.
- Re-check at every tier hand-off and at acceptance (time passes while offers wait).
- Concurrency: one acceptance per donation; expiry during an animal offer closes it.
- Audit/trace: one `WasteRoute` per tier change; totals reconcile to donated kg.
- Copy: never say food is "safe", "approved" or "vet-approved" to donors; animal partners see the
  rule version applied.

### 13.6 External reviews required

- **Veterinary:** species-specific `AnimalFoodRule` criteria (and review dates) by a qualified
  veterinarian (ADR-0007); suitability of human food for street dogs, cats, cattle, birds.
- **Legal:** feeding street animals (municipal rules, Animal Welfare Board guidance), liability for
  individual feeders, and whether S6 Part V IV(8) "surplus food should be discarded" (Q16)
  affects re-routing of catering surplus; composting and disposal rules.

### 13.7 Owner decisions still required

> **Update (2026-12-26):** items 1–5 are placed in Phase 7 by owner decision 1 (§14.1); they
> are decided in the Phase 7 ADR, not the Phase 5 ADR. §13.8 milestones 3–4 move to Phase 7.

1. Amend ADR-0007 (beneficiaries beyond shelters; disposal step) through the Phase 5 ADR.
2. New partner kinds and whether individual feeders may register; their verification.
3. Decline-reason list and which reasons block the animal tier.
4. Whether DISPOSAL is a tier with partners or an admin-recorded outcome.
5. Whether animal offers are in Phase 5 at all (P6 recommends the tier stays disabled).
6. The existing §12 register (P1–P10), D17 scope for job-driven transitions, Q20 (still
   undecided), and posting, which stays closed while C2–C4 are held.

### 13.8 Recommended milestones (each needs separate authorisation)

1. Phase 5 ADR: decide §2, §12 and §13.7; amend ADR-0007 and ADR-0003 as decided.
2. Human tier: `Offer`, allocator, accept/decline with reasons, re-check, `WasteRoute` (tier
   HUMAN only), tests. Runs on test data while posting is closed.
3. Soil and disposal outcomes with `WasteRoute`; admin routing review.
4. Animal tier, only after a vet-approved rule exists: `AnimalFoodRule` admin, species-aware
   engine, partner kinds, animal offers; `animalTier.enabled` derived from active rules.
5. Phase 6 links: pickup, condition checklist and handover close the trace.

Dependencies: posting needs an active rule (C2–C4 held) and the pilot blockers (§8 item 9,
confirmed); the animal tier needs the veterinary review; job-driven transitions need a D17-style
audit decision.

## 14. Owner decisions for Phase 5 (2026-12-26)

**Recorded owner decisions, dated 2026-12-26.** They direct the Phase 5 ADR, which is not drafted
yet; no code, model, API, test, rule or configuration changes with them. Posting stays closed
(ADR-0015: C2–C4 held, Q20 undecided, pilot blockers confirmed); nothing here authorises a pilot.

### 14.1 Decisions

1. **Phase placement:** Animals, Soil and Disposal belong in **Phase 7**, not Phase 5. Phase 5 is
   the human (NGO) distribution tier only (§2.6 / P6: the animal tier stays disabled).
2. **Human tier exhausted:** the donation becomes **unallocated** and is escalated to admin. **No
   automatic next-tier routing.**
3. **Decline reasons:** recorded as a structured value. **No automatic routing** based on them.
4. **Audit mechanism (P1, C4):** reuse D17 Option A, the exact-allowlist system audit mechanism.
5. **System audit actions:** exactly three new actions were first **provisionally approved**
   (`offer.created`, `offer.expired`, `donation.unallocated`), subject to the safety-recheck
   failure semantics. **Superseded the same day by §14.4:** exactly four, adding
   `donation.recheck_failed`. D17's three actions are unchanged.
6. **Donation status (P2, C1 option b):** the donation stays `listed` while an offer is open; the
   offer lifecycle is tracked on `Offer`.
7. **Real-time (P4):** **15-second polling** for Phase 5; Socket.IO is deferred.
8. **Notification payloads (C5 option a):** events carry ids only; details are fetched over REST.

Consequences to carry into the Phase 5 ADR (not further decisions):

- Decision 2 amends ADR-0005's "after 3 attempts in a tier, the donation moves to the next tier"
  for Phase 5; the Phase 5 ADR must state this amendment. ADR-0007's tier chain is deferred to the
  Phase 7 ADR.
- Decision 7 departs from ARCHITECTURE's Socket.IO plan for Phase 5; the ADR records it.
- §9.4 step 4 ("set the donation to `offering`") and §9.1's `offering` state follow option (a)
  and are superseded by decision 6.

### 14.2 Open before the ADR is drafted (analysis; recommendations, not approvals)

> **Update (2026-12-26):** item 1 is decided in §14.4 (a distinct `review_required` status and
> `donation.recheck_failed`); items 2–4 are carried into ADR-0016 (§5.4, §5.6, §5.2).

1. **Safety-recheck failure** (§9.4 step 2). Not an ordinary unallocated outcome, and not to be
   folded into `donation.unallocated`. _Recommendation:_ stop allocating, close any open offer,
   and record a distinct system action `donation.recheck_failed` (summary: failed codes, rule
   versions) with the donation left `listed` for admin review; expiry still applies. This needs
   one further allowlisted action — an owner decision, because only three are approved.
   _Alternative without a new action:_ the donation goes `unallocated` with a reason, which the
   owner has excluded.
   **Superseded (owner, 2026-12-26; ADR-0016 §2 decisions 5 and 9–11):** a failed re-check moves
   the donation `listed → review_required` (not left `listed`), closes an open offer as
   `closed_safety_review`, and is audited as `donation.recheck_failed`, now one of the four
   approved system actions; expiry still takes precedence. The audit and safety requirements above
   are unchanged.
2. **`donation.unallocated` conditions.** _Recommendation:_ when the human tier is exhausted,
   i.e. (a) `offers.maxAttemptsPerTier` offers have ended declined or expired, or (b) no eligible
   verified NGO exists within the radius at an allocation step — both while the re-check still
   passes and `safeUntil > now`. Not used for recheck failure, cancellation or expiry.
3. **Decline reasons.** _Recommendation:_ `excess`, `no_capacity`, `logistics`, `timing`,
   `quality_concern`, `other` (free text required for `other`, length-limited).
   `quality_concern` (and `other` if its text raises one) goes to an admin review queue; no
   reason changes routing (decision 3), and `quality_concern` is not proof of unsafe food.
4. **Attempts and timeout.** ADR-0005 (accepted) sets the NGO/partner timeout (5 min) and attempts
   per tier (3) "directly from the requirements"; they apply to Phase 5 NGO offers as they are.
   Partner (animal, compost) offers are Phase 7 and are not covered here.

### 14.3 Can be specified in the ADR without a further owner decision

- Trigger conditions: `offer.created` when the allocator inserts an open `Offer` (first and each
  next attempt); `offer.expired` when the timeout sweep moves an offer `open → expired` at
  `expiresAt ≤ now`; `donation.unallocated` per §14.2 item 2.
- Actor and IP: these entries have no actor and `ip: 'system'`, accepted only for allowlisted
  actions; user-triggered events (`offer.accepted`, `offer.declined`, donor cancel) keep the user
  and request IP. Summaries carry donation, offer and organisation ids, attempt and reason codes.
- Atomicity: each audit entry is written in the same transaction as its state change.
- P2 consistency (as first written; superseded in part below): donor cancel and donation expiry
  update the donation conditionally (`status: 'listed'`) and close the open offer (`open →
closed`) in one transaction; accept
  filters `{ status: 'open', expiresAt > now }` and checks the donation is still `listed`, so
  accept after cancel or expiry gets 409. The open-offer partial unique index keeps one open
  offer. Donation expiry stays `donation.expired` (D17), with the closed offer id in its summary;
  the expiry sweeper still needs its own approval (PHASE-5-HANDOFF §4 item 3).
  **Superseded (owner, 2026-12-26; ADR-0016 §2 decisions 15–16, §4, §5.5, §7):** donor cancel is
  conditional on `listed`, `review_required` or `unallocated`; the donor cannot cancel an
  `accepted` donation directly, and the admin-controlled release or cancellation workflow for it
  is unresolved. Expiry is conditional on `listed`, `review_required`, `unallocated` or
  `accepted` (awaiting handoff) with `safeUntil ≤ now`; food already handed over (Phase 6) is not
  recalled by expiry. Both close an open offer as `withdrawn` (with `closedReason`), not
  `closed`; a safety closure stays `closed_safety_review`, and a real timeout stays `open →
expired` with `offer.expired`.
- Decline-reason storage and the admin review list; polling interval constant and inbox endpoint.

### 14.4 Further owner decisions (2026-12-26) and the ADR draft

Recorded owner decisions, superseding §14.1 item 5 and resolving §14.2 item 1:

- Exactly **four** new system audit actions: `offer.created`, `offer.expired`,
  `donation.unallocated`, `donation.recheck_failed`. No other new system action.
- A safety re-check failure moves the donation to a distinct **`review_required`** status, never
  `unallocated`; an affected open offer closes as **`closed_safety_review`**.
- **Expiry takes precedence** over an outstanding review: if `safeUntil` passes, the donation
  becomes `expired`.
- An admin may **relist** a `review_required` donation only after a fresh successful re-check and
  only while `safeUntil` is in the future; no automatic relisting. Relisting is an admin-audited
  event (real actor and IP), not a system action.

The Phase 5 design is drafted as **[ADR-0016](../decisions/0016-phase-5-human-tier-allocation-and-offers.md)
(Proposed, not accepted)**. Where this plan differs, ADR-0016 governs once accepted; in
particular §9.1 (option (a), `offering`), §9.4 step 4 ("set the donation to `offering`") and step
5 ("move to the next tier"), and §10.2's inline next attempt are superseded. Its open owner
questions are ADR-0016 §12.

Also recorded the same day, in ADR-0016 §2 (decisions 14–17), resolving ADR-0016 §12 items 1, 2, 3
and 6. ADR-0016 stayed **Proposed** then; these decisions did not accept it (it was
accepted on 2026-12-27):

- **14:** no eligible verified NGO at an allocation step → `unallocated`
  (`after.reason: 'no_eligible_ngo'`), not left `listed` for automatic retry.
- **15:** donor cancel from `listed`, `review_required` and `unallocated`; not directly from
  `accepted` (admin-controlled release or cancellation workflow, not yet designed).
- **16:** `unallocated` and `accepted` donations awaiting handoff expire at `safeUntil`; food
  already handed over is not recalled by expiry.
- **17:** `donation.recheck_failed` has two attribution contexts under one action name: from the
  allocator `ip: 'system'` with no actor; from an accept request the accepting user and real IP.
  The system-IP allowlist is not broadened.

Further decisions the same day, in ADR-0016 §2 (decisions 18–24; ADR-0016 then stayed
**Proposed**, accepted 2026-12-27):

- **18:** scoring P5 (N = 0.5 without history), P7 (R = 0.5 for all), P9 (scores and rankings
  admin-only), P10 (volunteer offers deferred to Phase 6).
- **19:** each admin relist increments `allocationRound`; attempts are counted per round;
  `declined` and `expired` organisations stay excluded in every round.
- **20:** an offer closed as `closed_safety_review` does not exclude its NGO from a later round.
- **21:** decline reasons `excess`, `no_capacity`, `logistics`, `timing`, `quality_concern`,
  `other`; note required for `other` and `quality_concern`, at most 500 characters; an optional
  admin list; no reason changes routing or starts a safety transition.
- **22:** admin release or cancellation of `accepted` donations deferred to Phase 6; it must be
  designed before pilot authorisation.
- **23:** admins may only view `unallocated` donations.
- **24:** an accepted offer keeps `accepted` as history after its donation expires; the
  donation's status is authoritative for availability.

**Implementation (uncommitted, 2026-12-27):** see ADR-0016 §14. Implemented, but the allocator
and timeouts are callable only (tests and the manual `npm run allocation:run -w server`
command, refused in production). Nothing is scheduled, posting stays closed and no rule is
active.

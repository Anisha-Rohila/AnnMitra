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

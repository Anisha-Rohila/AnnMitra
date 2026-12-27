# ADR-0016: Phase 5 — human-tier allocation, offers, safety review and polling

- Status: **Accepted (2026-12-27).** Drafted 2026-12-26. The owner formally accepted this record on
  2026-12-27, including the design details listed in §12 and every choice marked "proposed" in it
  (those labels are kept as history). The owner decisions it records keep their own dates:
  2026-12-26 (decisions 1–24) and 2026-12-27 (decision 25) (§2). The design is implemented in the
  working tree but uncommitted (§14). Acceptance does **not** authorise scheduling any job (§12 item
  8), activating a rule, opening food posting, a pilot or production, or Phase 6 or 7 work.
- Amends (accepted 2026-12-27): [ADR-0005](0005-offer-lifecycle-defaults.md) (tier escalation, for
  Phase 5 only); ARCHITECTURE §3 (Phase 5 stops at the human tier), §8 (`Offer`, `Notification`,
  donation statuses, `allocationRound`, `Notification.ref`), §1, §9 and §13 (Socket.IO deferred;
  15-second polling), and §4 (no automatic next tier in Phase 5). Defers
  [ADR-0007](0007-zero-waste-routing-and-animal-tier.md)'s tier chain to the Phase 7 ADR. Extends
  ADR-0015 D17's allowlist by exactly four actions.
- Leaves unchanged: every ADR-0015 decision (seven categories, P1 rejected, C1 withdrawn, C2–C4
  held, Q20 undecided, pilot blockers confirmed), D17's three actions, ADR-0003 roles, ADR-0006.
- Planning: [PHASE-5-PLAN.md](../phases/PHASE-5-PLAN.md) §9–§14;
  [PHASE-5-HANDOFF.md](../phases/PHASE-5-HANDOFF.md).

## 1. Context

Phase 4 left donations that can be listed, cancelled by the donor and (write side only) expired
(`DONATION_TRANSITIONS`: `listed → cancelled | expired`). No donation can be posted in any deployed
environment: no food-safety rule is active, C2–C4 are held and the Post food submit is not
connected. Phase 5 is therefore built and tested on test data only.

ARCHITECTURE §13 places allocation, offers, timeouts and notifications in Phase 5, pickups and the
condition checklist in Phase 6, and the zero-waste tiers in Phase 7. The owner confirmed on
2026-12-26 the routing direction People → Animals (food still safe for people only) → Soil →
Appropriate disposal (REQUIREMENTS §2, PHASE-5-PLAN §13) and placed everything after People in
Phase 7.

## 2. Owner decisions recorded here (2026-12-26; decision 25 on 2026-12-27)

1. Animals, Soil and Disposal belong to Phase 7. Phase 5 is the human (NGO) distribution tier.
2. When the human tier is exhausted, the donation becomes `unallocated` and escalates to admin. No
   automatic next-tier routing.
3. Decline reasons are structured values. No automatic routing based on them.
4. Reuse ADR-0015 D17 Option A, the exact-allowlist system audit mechanism.
5. Exactly four new system audit actions are approved: `offer.created`, `offer.expired`,
   `donation.unallocated`, `donation.recheck_failed`. No other new system action; D17's three
   (`admin.seeded`, `donation.expired`, `food_safety_rule.created`) are unchanged.
6. The donation stays `listed` while offers are tracked separately on `Offer`.
7. Phase 5 uses 15-second polling. Socket.IO is deferred.
8. Notification events carry ids only; clients fetch details over REST.
9. A safety re-check failure moves the donation to a distinct `review_required` status, never
   `unallocated`.
10. An open offer affected by a safety failure closes as `closed_safety_review`, not `expired` or
    `declined`.
11. Expiry takes precedence over an outstanding safety review: if `safeUntil` passes, the donation
    becomes `expired`.
12. An admin may relist a `review_required` donation only after a fresh successful safety re-check
    and only while `safeUntil` is in the future. No automatic relisting.
13. Admin relisting is an admin-initiated audited event with the real admin actor and request IP; it
    is not a system audit action.

Further owner decisions (2026-12-26), resolving §12 items 1, 2, 3 and 6. They do not accept this
ADR:

14. **No eligible NGO (§12 item 1): `unallocated`.** When no eligible verified NGO exists at an
    allocation step, the donation moves `listed → unallocated` (`donation.unallocated`,
    `after.reason: 'no_eligible_ngo'`); it is not left `listed` for automatic retry. The same
    prerequisites apply as for exhausted attempts: the re-check passes, `safeUntil > now`, no open
    offer.
15. **Donor cancel (§12 item 2):** the donor may cancel from `listed`, `review_required` and
    `unallocated`. The donor **cannot** cancel an `accepted` donation directly; it is released or
    cancelled only through an admin-controlled workflow.
16. **Expiry (§12 item 3):** `unallocated` donations, and `accepted` donations still awaiting
    handoff, expire when `safeUntil` is reached. Food already handed over cannot be recalled by this
    expiry workflow; "accepted" (awaiting handoff) and "handoff completed" stay distinct states.
17. **`donation.recheck_failed` attribution (§12 item 6): two contexts.** From the allocator:
    `ip: 'system'`, no actor. From an accept request: the accepting user as actor and the real
    request IP. The same approved action name in both. D17's rule that a `'system'` entry has no
    actor is unchanged, and the system-IP allowlist is not broadened.

Further owner decisions (2026-12-26), resolving §12 item 7 and the exclusion part of item 4. They do
not accept this ADR and change no other scoring factor, weight, formula or allocation rule:

18. **Scoring (PHASE-5-PLAN P5, P7, P9, P10):**
    - **P5:** an NGO with no allocation history gets a fixed neutral Need score `N = 0.5`.
    - **P7:** the Reliability factor `R` is fixed at `0.5` for every NGO in Phase 5. Reliability
      data and dynamic reliability scoring stay deferred to Phase 6 (`usedFromPhase: 6`).
    - **P9:** allocation scores and comparative rankings are visible to admins only. An NGO sees
      only its own offers and never other NGOs' scores or rankings.
    - **P10:** volunteer offers are deferred to Phase 6. Phase 5 allocation is limited to the
      approved human NGO tier.
19. **Relisting and allocation rounds (§12 item 4):** each successful explicit admin relisting
    increments `allocationRound`; offer attempts are counted per round. An NGO that declined an
    offer for the donation, or let one lapse (`expired`), stays excluded in every later round for
    that donation; relisting never resets these exclusions, and candidate generation in each round
    enforces them. All earlier offers, declines, lapses and audit history are kept. Relisting still
    requires an explicit admin action, a fresh successful re-check and `safeUntil` in the future
    (decisions 12–13).

Further owner decisions (2026-12-26), resolving the open part of §12 item 4 and item 5. They do not
accept this ADR and do not alter decisions 1–19:

20. **Safety-review closures and relisting:** an offer closed as `closed_safety_review` does not
    count as an NGO decline or lapse. After an explicit admin relist, a fresh successful safety
    re-check and confirmation that `safeUntil` is still in the future, that NGO stays eligible in a
    later allocation round. The permanent exclusions for `declined` and `expired` (offer lapse)
    offers are unchanged (decision 19). Earlier closed offers, declines, lapses and audit history
    are kept, and candidate generation enforces these distinctions across rounds.
21. **NGO decline reasons:** the taxonomy is `excess`, `no_capacity`, `logistics`, `timing`,
    `quality_concern`, `other`. A note is required for `other` and `quality_concern` and optional
    for every other reason; at most 500 characters. An optional admin-only list of `quality_concern`
    declines may be provided. A quality concern does not automatically mark food unsafe, does not
    automatically trigger a safety transition, and does not change allocation routing. Decline
    reasons never automatically route food to another tier. No mandatory safety-review gate is
    required merely because an NGO reports a quality concern. An NGO's decline is not a platform
    safety re-check (§6).

Further owner decisions (2026-12-26), resolving the open parts of §12 items 2 and 3. They do not
accept this ADR and do not alter decisions 1–21:

22. **Admin release or cancellation of `accepted` donations: deferred to Phase 6.** No admin release
    or cancellation path is implemented in Phase 5. An `accepted` donation stays `accepted` until
    handoff or expiry under the existing rules (decisions 15–16). This workflow must be designed
    before pilot authorisation.
23. **Admin permissions on `unallocated` donations:** admins may view them in Phase 5. Admins cannot
    manually restart allocation, cannot cancel an `unallocated` donation, and cannot bypass
    eligibility filters or override NGO exclusions. No automatic retry. Donor cancel and expiry are
    unchanged (decisions 15–16).
24. **An accepted offer after its donation expires:** the offer keeps status `accepted` as
    historical evidence; the donation's `expired` status is authoritative for current availability.
    All audit history is kept. Any UI or API showing current availability uses the donation's
    status, not the offer's status alone.

Further owner decision (2026-12-27), resolving §12 item 9. It does not accept this ADR and does not
alter decisions 1–24:

25. **Safety-aware offer timeout (L4).** When an open offer reaches `expiresAt`, the donation is
    re-checked against the currently active rules **before** a lapse is recorded. Re-check passes:
    the genuine timeout is unchanged (`open → expired`, `offer.expired`, the NGO excluded in every
    round, decision 19). Re-check fails (rule withdrawn, inactive, missing or otherwise no longer
    valid): donation `listed → review_required`, the offer `open → closed_safety_review` (not
    `expired`), and one `donation.recheck_failed` with `ip: 'system'`, no actor and
    `trigger: 'offer_timeout'`; this is not an NGO lapse, so the NGO stays eligible after an
    explicit admin relist and a fresh successful re-check (decision 20), while `declined` and
    genuine `expired` exclusions stay permanent. `offer_timeout` is the third approved trigger
    context of `donation.recheck_failed`, alongside `allocation` and `offer_accept` (decision 17).
    No new audit action; the system-IP allowlist stays exactly seven actions.

Everything below §2 that is not one of these decisions is marked either **settled by an accepted
record** (with its source) or **proposed** (owner may change it; §12 lists the open ones).

## 3. Scope

In: allocation to verified NGO organisations; sequential offers; accept and decline (with reason);
offer timeout; donor cancel and donation expiry closing an open offer; safety re-check and review;
admin escalation (`unallocated`) and admin relisting from review; durable notifications read by
polling. Out: Animals, Soil, Disposal and any partner offers (Phase 7); volunteers, pickups, OTP,
condition checklist and reliability events beyond Δ 0 (Phase 6); Socket.IO.

## 4. Donation statuses and transitions

New statuses: `review_required`, `unallocated` (decisions 2, 9) and `accepted`. `accepted` is
owner-confirmed through decisions 15, 16, 22 and 24 (it awaits a Phase 6 handoff; PHASE-5-PLAN §9.1
proposed it in both options). `Donation.allocationRound` (integer ≥ 1, default 1) counts allocation
rounds; each admin relist adds 1 (decision 19). There is no `offering` status (decision 6).

| From              | To                | Trigger                                           | Audit                                                              |
| ----------------- | ----------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| `listed`          | `accepted`        | An NGO accepts the open offer (§5.3)              | `offer.accepted` (NGO user, IP)                                    |
| `listed`          | `cancelled`       | Donor cancel; closes any open offer (§5.5)        | `donation.cancelled` (donor, IP)                                   |
| `listed`          | `expired`         | `safeUntil ≤ now`; closes any open offer (§7)     | `donation.expired` (system)                                        |
| `listed`          | `review_required` | Safety re-check fails (§6)                        | `donation.recheck_failed` (system; accepting user at accept, §6.1) |
| `listed`          | `unallocated`     | Human tier exhausted (§5.6)                       | `donation.unallocated` (system)                                    |
| `review_required` | `expired`         | `safeUntil ≤ now` (decision 11)                   | `donation.expired` (system)                                        |
| `review_required` | `listed`          | Admin relists after a fresh passing re-check (§8) | `donation.relisted` (admin, IP)                                    |
| `review_required` | `cancelled`       | Donor cancel (decision 15)                        | `donation.cancelled` (donor, IP)                                   |
| `unallocated`     | `cancelled`       | Donor cancel (decision 15)                        | `donation.cancelled` (donor, IP)                                   |
| `unallocated`     | `expired`         | `safeUntil ≤ now` (decision 16)                   | `donation.expired` (system)                                        |
| `accepted`        | `expired`         | `safeUntil ≤ now`, awaiting handoff (decision 16) | `donation.expired` (system)                                        |

Donor cancel (decision 15): **settled** from `listed`, `review_required` and `unallocated` (rows
above); **not permitted** from `accepted`. The admin-controlled release or cancellation workflow for
`accepted` donations is deferred to Phase 6 and must be designed before pilot authorisation
(decision 22), so in Phase 5 an `accepted` donation leaves only by expiry (handoff is Phase 6).
Admins may only view `unallocated` donations: no admin cancel, restart of allocation, bypass of
eligibility filters or override of exclusions (decision 23). A handed-over state is Phase 6 and is
not subject to this expiry (decision 16). Undecided transitions are refused (fail closed), and
`cancelled`, `expired` stay terminal.

Every transition is one conditional update on the current status (and, where relevant, `safeUntil`),
as Phase 4 `cancel` and `expireOne` already do, so a lost race is a no-op, never a second write.
Phase 4's `DONATION_TRANSITIONS`, `expiryFilter` (`status: 'listed'`) and `expireOne` must be
extended for expiry from `review_required`, `unallocated` and `accepted` (decisions 11 and 16), and
the Phase 4 `cancel` filter (`status: 'listed'`) for donor cancel from `review_required` and
`unallocated` (decision 15); this is a contract change to Phase 4 code, made under this ADR once
accepted.

## 5. Offers and allocation

### 5.1 `Offer` (extends PHASE-5-PLAN §9.2)

`tier` is `'human'` only in Phase 5. `status`: `open`, `accepted`, `declined`, `expired`,
`withdrawn`, `closed_safety_review`. `withdrawn` (from §9.2) is used when the donor cancels or the
donation expires, with `closedReason: 'donor_cancelled' | 'donation_expired'` (proposed field).
`withdrawn` is distinct from `declined` (an NGO choice), `expired` (offer timeout) and
`closed_safety_review` (safety); both closures share `withdrawn` because neither involves the NGO,
and `closedReason` plus the donation's audit entry tell them apart. Each offer stores
`allocationRound` and `attempt` (1-based within the round), so attempts are counted per round and
exclusions can be applied across rounds (decisions 19–20). `declineReason` and `declineNote` (§5.4).
Indexes from §9.2, including the **partial unique index `{ donation: 1 }` where `status: 'open'`**,
which enforces at most one open offer per donation in the database.

### 5.2 Allocation step (human tier only)

1. Load the donation with `status: 'listed'`, `safeUntil > now` and no open offer; otherwise stop.
2. Re-check safety (§6). On failure: §6 transition; stop.
3. Candidates: verified NGO organisations within `allocation.initialRadiusKm`, hard filters,
   excluding organisations already offered this donation in the current `allocationRound` and, in
   every round, organisations whose offer for this donation ended `declined` or `expired` (decision
   19). An offer closed as `closed_safety_review` does not exclude its organisation from a later
   round (decision 20). Scored with the existing formula, `N = 0.5` for an NGO without history and
   `R = 0.5` for all (decision 18). No volunteer candidates (decision 18).
4. If attempts so far in the current round `< offers.maxAttemptsPerTier` and a candidate exists: in
   one transaction, insert the open `Offer` (`expiresAt = now + offers.timeoutMinutes`) and audit
   `offer.created`.
5. Otherwise: §5.6.

ADR-0005 (accepted) sets the NGO/partner timeout (**5 minutes**) and attempts per tier (**3**)
"directly from the requirements"; they apply to Phase 5 NGO offers unchanged. They are not extended
to Phase 7 partners by this ADR.

### 5.3 Accept

`POST /api/v1/offers/:id/accept` by the owner of the offered verified NGO. In one transaction: (1)
read the offer `{ _id, status: 'open', expiresAt > now }` and its donation
`{ status: 'listed', safeUntil > now }`; if either does not match, abort and return 409; (2)
re-check safety (§6.1), with the active rules read inside each transaction attempt, so a retry after
a concurrent rule withdrawal sees the withdrawal; (3a) on pass: offer `open → accepted`, donation
`listed → accepted` (both conditional), audit `offer.accepted`; (3b) on failure: the §6.2 transition
(donation `listed → review_required`, this offer `open → closed_safety_review`, audit
`donation.recheck_failed` attributed to the request, §6.1), **commit**, and return 422. Any failed
conditional update or audit write aborts the whole transaction. A concurrent expiry, cancel or
second accept makes the donation condition fail, so exactly one of them changes state. A repeat by
the same organisation after success returns 200 with the current offer and writes no second entry
(PHASE-5-PLAN §10.3).

### 5.4 Decline and decline reasons

`POST /api/v1/offers/:id/decline` with `{ reason, note? }`; conditional `open → declined`; audit
`offer.declined` (user, IP; `after` holds the reason, never the note). Reasons (**decision 21**):
`excess`, `no_capacity`, `logistics`, `timing`, `quality_concern`, `other`. `note` is trimmed,
**required for `other` and `quality_concern`** and optional otherwise (decision 21), stored and
shown to admins only. Length: at most **500 characters** (decision 21), matching the existing
`DONATION_LIMITS.notesMax` (500). A decline of a non-open offer gets 409; a repeat by the same
organisation after success returns 200 and writes nothing. No reason changes routing (decision 3):
the next allocation step runs as after a timeout. **Decision 21:** an optional admin-only list of
`quality_concern` declines may be provided (not a status change, not a gate, review optional). **No
such admin review mechanism exists today**; the only admin queue is organisation verification
(`VerificationQueuePage`). A quality concern is not proof that food is unsafe and does not by itself
start §6.

### 5.5 Donor cancel and expiry with an open offer

Donor cancel (from `listed`, `review_required` or `unallocated`, decision 15; only `listed` can have
an open offer) and expiry each run one transaction: conditional donation update, then update the
open offer (if any) `open → withdrawn` with its `closedReason`, then the existing audit entry
(`donation.cancelled` by the donor; `donation.expired` by the system) whose `after` includes the
closed offer id. A concurrent accept then fails its donation condition and gets 409. When an
`accepted` donation expires, its accepted offer keeps status `accepted` as history and is not
changed; current availability is read from the donation's status, never the offer's alone (decision
24).

### 5.6 Human tier exhausted: `unallocated`

`listed → unallocated` with `donation.unallocated` when, at an allocation step, the re-check passes,
`safeUntil > now`, there is no open offer, and either (a) `offers.maxAttemptsPerTier` offers **in
the current `allocationRound`** have ended `declined` or `expired`
(`after.reason: 'attempts_exhausted'`), or (b) no eligible verified NGO exists within the radius
(`after.reason: 'no_eligible_ngo'`, decision 14; no retry). When candidates run out part-way through
a round, the reason is `no_eligible_ngo` (`attempts_exhausted` only when the round used every
attempt). No automatic next tier (decision 2). Admin escalation means visibility only in Phase 5
(decision 23): an `unallocated` donation leaves only by donor cancel or expiry.

### 5.7 Timeout

A sweep finds `{ status: 'open', expiresAt ≤ now }` and, per offer in one transaction, first
re-checks a donation that is still `listed` with `safeUntil > now` (active rules read inside that
transaction attempt). On failure it performs the §6.2 hold with `trigger: 'offer_timeout'` and
records no lapse (decision 25). Otherwise (re-check passes, or `safeUntil` has passed, where expiry
takes precedence and the donation is left for §7) it updates `open → expired` and audits
`offer.expired`. The next attempt is a separate allocation step (§5.2), which writes its own
`offer.created`. Accept filters `expiresAt > now`, so accept and the sweep never both succeed.
Reliability: timeout recorded with Δ 0 (ARCHITECTURE §5); no reliability events are written in
Phase 5. **Scheduling any sweep or allocator job needs separate owner approval**, as the Phase 4
expiry sweeper does.

**Where these run.** The allocation step (§5.2) and the timeout run **only outside an HTTP
request**, which is why their entries are system actions (`ip: 'system'`, no actor; §6.1). They are
never run inline in a request (PHASE-5-PLAN §10.2's inline next attempt stays superseded). Until
scheduling is authorised they run only when called directly: in tests, or by the manual one-shot
command `npm run allocation:run -w server -- <task>`, which refuses `NODE_ENV=production` (§14).
Without either, no first offer is created and nothing times out.

## 6. Safety re-check and review

### 6.1 When

Settled by ADR-0015 D13: before every offer the listing is re-checked against the active rules
(`checkDonationSafety` with `activeRules()`), so a withdrawn rule stops further allocation.
**Proposed (fail closed), settled only by accepting this ADR:** also at acceptance (§5.3). Decision
17 fixes the attribution if it is accepted; it does not by itself approve the check. A failure there
refuses the accept (422) and **performs the §6.2 transition in the same request**, so the hold does
not wait for an allocator or sweep run, which needs separate approval (§5.7).

**Attribution (owner decision 17; consistent with the Phase 1 audit service and D17):**
`ip: 'system'` with no actor is for writes that run **without an HTTP request** (`audit.service.js`;
ADR-0015 D17). An accept request is an HTTP request, so writing `'system'` there would hide a
request that happened, the mirror of the rejected Option D. The entry is therefore
`donation.recheck_failed` with the **accepting user as actor and the request IP**, and
`after.trigger: 'offer_accept'`. This is the same approved action name, not a new action, and does
not touch `AUDIT_SYSTEM_IP_ACTIONS` (`recordAudit` accepts any known action with a real IP). From
the allocator (no request) the same action is written with `'system'` and no actor,
`after.trigger: 'allocation'`; from the offer timeout (no request) likewise, with
`after.trigger: 'offer_timeout'` (decision 25).

### 6.2 Failure transition

In one transaction: donation `{ _id, status: 'listed', safeUntil > now }` → `review_required`; any
open offer `open → closed_safety_review`; audit `donation.recheck_failed` (entity `donation`) with
`before: { status: 'listed' }` and `after`:
`{ status, trigger, failedCodes, ruleVersions, allocationRound, closedOfferId? }`, the same fields
in all three contexts, where `allocationRound` is the donation's current round, `closedOfferId` is
present only when an open offer was closed, and `trigger` is `allocation`, `offer_accept` or
`offer_timeout` (decisions 17 and 25), `failedCodes` are the shared validation codes and
`ruleVersions` the `{ ruleId, version }` pairs applied. No item text, notes, addresses, photos or
personal data are stored.

Exactly once per transition: the conditional update matches only `listed`; a re-check of a donation
already in `review_required` performs no transition and writes no entry. While `review_required` no
offer is created and no offer can be accepted. A failed donation is never moved to `unallocated` and
never routed to Animals, Soil or Disposal.

If `safeUntil` has already passed, the failure path does not run; expiry (§7) applies.

## 7. Expiry

`safeUntil` stays authoritative. Expiry moves `listed`, `review_required`, `unallocated` or
`accepted` (awaiting handoff) to `expired` with the existing `donation.expired` system action (no
new action), closing any open offer as `withdrawn` in the same transaction (§5.5). Its filter is
`{ status: { $in: ['listed', 'review_required', 'unallocated', 'accepted'] }, safeUntil ≤ at }`
(decisions 11 and 16); a Phase 6 handed-over state is never in it; relisting requires
`safeUntil > now`; so an expired donation can never be relisted or re-offered, and an expiry and a
relist cannot both succeed. **This ADR does not build or schedule the expiry sweeper** (PHASE-4-PLAN
§47.3; PHASE-5-HANDOFF §4 item 3).

## 8. Admin relisting from review

`POST /api/v1/admin/donations/:id/relist` (admin only, `authorize(ROLES.ADMIN)` as the existing
admin routes). In one transaction: run a fresh `checkDonationSafety` with the active rules (read
inside each transaction attempt, as in §5.3 and §5.7); if it fails, refuse (422) and change nothing;
otherwise update `{ _id, status: 'review_required', safeUntil > now }` → `listed` and audit
**`donation.relisted`** (proposed name) with the admin as actor and the request IP;
`before: { status: 'review_required', allocationRound }` (the round being closed),
`after: { status: 'listed', ruleVersions, recheckedAt, allocationRound }` (the new round), plus an
optional admin note (proposed ≤ 500, as `notesMax`). Not in the system allowlist; never
`ip: 'system'` (decisions 12–13). No automatic relisting (decision 12). **Decision 19:** relisting
increments `allocationRound`; attempts are counted per round; offers from earlier rounds are kept,
and organisations that declined or let an offer expire stay excluded, so a relist cannot re-offer
them. An organisation whose offer closed as `closed_safety_review` (not its choice) may be offered
again in a later round (decision 20). **Proposed:** `allocationRound` starts at 1.

## 9. Audit

Mechanism: D17 Option A. `recordAudit` accepts `ip: 'system'` only for actions in
`AUDIT_SYSTEM_IP_ACTIONS` and only with no actor. After this ADR the list is exactly the seven
actions below plus nothing else; a test asserts `'system'` is refused for every other action. Each
entry is written in the same transaction as its state change; if the audit write fails, the
transaction aborts and no state changes (as `expireOne`).

| Action                     | Entity   | Actor / IP      | Trigger                                                                     |
| -------------------------- | -------- | --------------- | --------------------------------------------------------------------------- |
| `admin.seeded`             | user     | none / `system` | Unchanged (D17)                                                             |
| `donation.expired`         | donation | none / `system` | §7 (D17); `after` may include closed offer                                  |
| `food_safety_rule.created` | rule     | none / `system` | Unchanged (D17)                                                             |
| `offer.created`            | offer    | none / `system` | §5.2 step 4, each attempt                                                   |
| `offer.expired`            | offer    | none / `system` | §5.7, real timeout only                                                     |
| `donation.unallocated`     | donation | none / `system` | §5.6; `after.reason` `attempts_exhausted` or `no_eligible_ngo`              |
| `donation.recheck_failed`  | donation | none / `system` | §6.2 from the allocator or offer timeout (decision 25), once per transition |

`donation.recheck_failed` written inside an accept request uses that user and IP instead (§6.1); it
is the same action and the allowlist is unchanged.

User-triggered actions keep the user and request IP and are not system actions: `offer.accepted`,
`offer.declined` (NGO owner), `donation.cancelled` (donor), `donation.relisted` (admin). A new audit
entity `offer` is added. Closure kinds stay distinct: real timeout `offer.expired`; safety closure
inside `donation.recheck_failed`; expiry closure inside `donation.expired`; cancel closure inside
`donation.cancelled`. Payloads follow the existing `before`/`after` limits (`audit.sanitize.js`).

Payloads as implemented (ids are strings; every field is always present unless marked optional):

| Action                    | Entity, id                 | Actor / IP             | `before`                                                         | `after`                                                                                                     |
| ------------------------- | -------------------------- | ---------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `offer.created`           | offer, the new offer       | none / `system`        | none                                                             | `{ status: 'open', donationId, organizationId, allocationRound, attempt }`                                  |
| `offer.expired`           | offer, the timed-out offer | none / `system`        | `{ status: 'open' }`                                             | `{ status: 'expired', donationId, allocationRound, attempt }`                                               |
| `offer.accepted`          | offer, the accepted offer  | NGO owner / request IP | `{ status: 'open' }`                                             | `{ status: 'accepted', donationId, donationStatus: 'accepted', allocationRound, ruleVersions }`             |
| `offer.declined`          | offer, the declined offer  | NGO owner / request IP | `{ status: 'open' }`                                             | `{ status: 'declined', reason, donationId, allocationRound }` (never the note)                              |
| `donation.unallocated`    | donation                   | none / `system`        | `{ status: 'listed' }`                                           | `{ status: 'unallocated', reason, allocationRound, attempts }`                                              |
| `donation.recheck_failed` | donation                   | §6.1 (three contexts)  | `{ status: 'listed' }`                                           | `{ status: 'review_required', trigger, failedCodes, ruleVersions, allocationRound, closedOfferId? }` (§6.2) |
| `donation.relisted`       | donation                   | admin / request IP     | `{ status: 'review_required', allocationRound }` (closing round) | `{ status: 'listed', allocationRound, ruleVersions, recheckedAt, note? }` (new round; §8)                   |

`attempt` (offer actions) is the offer's 1-based position within its round; `attempts`
(`donation.unallocated`) is the number of offers made in the current round. `allocationRound` on
offer actions is the offer's round, on `donation.unallocated` and `donation.recheck_failed` the
donation's current round. `reason` is a decline reason (§5.4) on `offer.declined` and
`attempts_exhausted` or `no_eligible_ngo` on `donation.unallocated`. `ruleVersions` are the
`{ ruleId, version }` pairs of the passing (accept, relist) or failing (re-check) safety check.
`note?` is present only when the admin gave one.

## 10. Notifications and updates

A durable `Notification` record (ARCHITECTURE §8) is written in the same transaction as the event it
reports (offer created for the NGO's owner; offer closed; donation unallocated or under review for
admins; outcome for the donor), unique on `{ user, type, ref }` and written as an upsert, so a retry
neither duplicates nor fails it. `ref` is the offer id for offer events and
`<donationId>:<allocationRound>` for donation events, so a second review after a relist is a new
notification, not a unique-key error that would abort the state change. Clients poll every **15
seconds** (`refetchInterval`) the inbox and notification list; events carry ids only and details
come from REST, which re-checks authorisation. No Socket.IO.

## 11. Security and failure handling

- Authorisation: only the owner of the offered verified organisation may accept or decline; donors
  see their own donation's outcome, not scores or other candidates (decision 18, P9); an NGO sees
  only its own offers; admins see everything. Unknown or foreign offer ids get 404.
- Idempotency: accept and decline are idempotent on state; the allocator is idempotent by state and
  the open-offer unique index; notifications are unique on `{ user, type, ref }`.
- Races: two allocators (unique index), accept vs timeout (`expiresAt` conditions), accept vs cancel
  or expiry (donation condition), re-check vs expiry (`safeUntil > now` on failure, `safeUntil ≤ at`
  on expiry), relist vs expiry (`safeUntil > now`).
- Rollback: every multi-document change uses `session.withTransaction` (the Phase 4 pattern); a
  crash mid-step leaves the previous state, and the next run starts again.
- Fail closed: no active rule, a failed or erroring re-check, or an unknown state stops allocation;
  nothing becomes `accepted` without a passing re-check.

## 12. Not decided by this ADR (owner)

1. No eligible NGO: **decided** (decision 14).
2. Donor cancel: **decided** (decision 15); the admin release or cancellation workflow for
   `accepted` donations: **deferred to Phase 6** (decision 22).
3. Expiry of `unallocated` and `accepted`: **decided** (decision 16); admin actions on `unallocated`
   (decision 23) and the accepted offer as history on expiry (decision 24): **decided**.
4. Relisting and attempts: **decided** (decisions 19 and 20).
5. Decline reasons, the note rule and the optional `quality_concern` admin list: **decided**
   (decision 21).
6. Acceptance-time attribution of `donation.recheck_failed`: **decided** (decision 17).
7. Scoring inputs P5, P7, P9, P10: **decided** (decision 18).
8. Approval to schedule any allocator or sweep job (separately from implementing it).
9. A rule withdrawn while an offer is open (L4): **decided** (decision 25, 2026-12-27).

**Formal acceptance: accepted by the owner on 2026-12-27.** Acceptance approves, in addition to
decisions 1–25, every design choice marked proposed here, among them: the safety re-check at
acceptance (§6.1); the `donation.relisted` name and payload and `allocationRound` starting at 1
(§8); `withdrawn` with `closedReason` (§5.1); the notification `ref` rule (§10); allocation and
timeouts running only outside requests (§5.7); and the amendments listed in the header.

## 13. Consequences

- Phase 6 adds pickups, handling and time-temperature evidence; Phase 7 decides Animals, Soil and
  Disposal (with veterinary and legal review) and amends ADR-0007 and ADR-0003.
- Posting stays closed; Q20, C2–C4 and the confirmed pilot blockers are unaffected. Automated tests
  passing is not pilot readiness.
- Phase 4 contracts change only where §4 and §7 say (new statuses, expiry and cancel filters).

## 14. Implementation status (2026-12-27, uncommitted)

The owner authorised implementation on 2026-12-26. That authorisation did **not** accept this ADR
(the owner accepted it separately on 2026-12-27, §12) and does not schedule any job, open posting,
activate a rule or authorise a pilot. Code in the working tree, not committed:

- **Implemented:**
  - Shared: `shared/src/offers/` (statuses, transitions, decline schema, fixed scoring) and the
    widened donation statuses and transitions.
  - Server: `server/src/modules/offers/` (`Offer`, `Notification`, allocator, offer timeout, safety
    hold, offer service and routes). The Phase 4 `cancel`, `expireOne` and `expiryFilter` are
    widened. The system allowlist is exactly the seven actions of §9.
  - API: `/offers/mine`, `/offers/:id`, `/offers/:id/accept`, `/offers/:id/decline`,
    `/notifications`, `/admin/allocation/*` (view only) and `/admin/donations/:id/relist`.
  - Client: an NGO offers page and an admin allocation page, both polling every 15 seconds; English
    copy, with Hindi and Punjabi as unreviewed drafts (ADR-0009; not shown in production).
- **Safety-aware timeout (decision 25):** `createOfferTimeout` needs `activeRules` and
  `useByCutoff`; `expireOffer` returns `'expired'` (genuine lapse), `'review_required'` (safety
  hold, `trigger: 'offer_timeout'`) or `null` (nothing due or already closed).
- **Callable, not scheduled:** `createAllocator().allocateOne`, `createOfferTimeout().expireOffer`,
  `createAllocationPass()` and `expireOne` run only when called: by tests, or by the manual one-shot
  command `npm run allocation:run -w server -- <timeouts|allocate|expire|all> [--limit N]`
  (`server/src/scripts/runAllocation.js`), which requires an explicit task, runs one pass and exits,
  and refuses `NODE_ENV=production`. Nothing in `app.js` or `server.js` constructs them; no timer,
  cron or worker exists (§12 item 8).
- **Disabled or closed:** food posting (Phase 4 submit path still closed); no food-safety rule is
  active, so every re-check fails closed and no offer can be created or accepted on real data; admin
  release of `accepted` donations (decision 22); admin actions on `unallocated` (decision 23).
- **Design specifics chosen in implementation** (proposed, settled on acceptance): see §5.6, §5.7
  and §10 (round counting, request-free allocation, notification `ref`); `offer.declined` stores the
  reason, never the note (§5.4); decline needs a signed-in, non-suspended NGO owner of the offer and
  a verified email, but not a still-verified organisation: verification gates receiving food
  (accept), while declining only releases the offer, and refusing it would turn a decline into a
  timeout that excludes the NGO anyway (no approved policy requires the check); "servings received"
  for Need is approximated by servings of accepted donations until Phase 6 records handoffs.

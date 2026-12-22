# Phase 5 technical design notes (2026-12-22)

**Recommendation only. No Phase 5 code exists and none was written.** Complements
`docs/phases/PHASE-5-PLAN.md` (scope, entry criteria) and `docs/phases/PHASE-5-HANDOFF.md`
(ready / blocked list); this file covers technical options only.

## Building blocks already present

| Need                       | Reusable now                                                                                   |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| Geospatial discovery       | `Donation.location` with a `2dsphere` index; organisation `location`; pilot service radius     |
| Priority by use-by time    | `{ status, safeUntil }` index (used by the expiry sweep, explain-plan verified)                |
| Atomic state changes       | conditional `findOneAndUpdate` + audit in one transaction (cancel, expiry pattern)             |
| Eligibility                | verified-organisation and verified-volunteer status from Phase 3                               |
| Audit                      | `recordAudit` in transactions; request-less audit **blocked by D17**                           |
| Notifications              | email sender with outbox in tests (Phase 1); no push/SMS                                       |

## Decisions already made (approved; not reopened here)

- **Offer model:** sequential, ranked offers to one organisation at a time; on decline or
  timeout the next feasible candidate is offered (`ARCHITECTURE.md` §4.3; ADR-0005, Accepted
  2026-12-20).
- **Timeouts:** NGO/partner offer timeout 5 minutes, 3 attempts per tier (ADR-0005). Volunteer
  timeout, attempts and no-show grace are **provisional** values (ADR-0005, `ARCHITECTURE.md`
  §10).
- **Acceptance:** in a MongoDB transaction with conditional updates; a sweeper processes expired
  offers (`ARCHITECTURE.md` §4.3).
- **Phase boundary:** Phase 5 is allocation, offers, timeouts and Socket.IO notifications.
  Volunteer assignment, NGO self-pickup, pickups, handover codes, checklist and reassignment are
  **Phase 6** (`ARCHITECTURE.md` §13, roadmap rows 5 and 6; §4.4).

## Decisions still open (for the Phase 5 ADR; see `PHASE-5-PLAN.md` §2, §11, §12)

1. Request-less audit for timer-driven changes (P1; the same question as ADR-0015 D17).
2. Donation status while an offer is open (P2): add an `offering` status, or keep `listed` and
   track the offer on `Offer` (`PHASE-5-PLAN.md` recommends the latter).
3. Adding the Socket.IO dependency, its handshake and rooms (P4).
4. P3, P5–P10 in `PHASE-5-PLAN.md` §12 (timeout reliability event, need-score cold start,
   animal tier, reliability factor, cancel during an offer, score visibility, volunteer offers).
5. Notification channels beyond in-app (email, SMS, web push) and consent.

## Phase 5 donation states (proposal, `PHASE-5-PLAN.md` §9.1 under option (b) of P2)

`listed → accepted` (a recipient accepts the open offer), `listed → cancelled` (donor; closes any
open offer), `listed → expired` (use-by passed; closes any open offer; needs D17),
`listed → unallocated` (all tiers exhausted). `accepted` hands over to Phase 6 (pickup). Each
transition: one conditional update on the current status plus its audit entry in one
transaction (the Phase 4 cancel pattern), refused with 409 on a lost race.

## Real-time updates: polling vs SSE vs WebSockets

| Option              | Fit                                                                                       | Costs                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Polling (TanStack Query `refetchInterval`) | Works today with no new dependency; 15–30 s is enough for offers measured in minutes | Extra requests; latency up to the interval                                              |
| Server-Sent Events  | One-way server → client, plain HTTP, no dependency in Express                             | Needs auth on a long-lived request (cookie or token in URL is a risk), sticky routing or a shared pub/sub if more than one instance |
| WebSockets / Socket.IO | Two-way, rooms per organisation                                                        | New dependency (approval), separate auth handshake, pub/sub adapter for scaling, more attack surface |

**Approved architecture:** `docs/ARCHITECTURE.md` already chooses **Socket.IO** for Phase 5 (diagram;
handshake authenticated with the access JWT, ARCHITECTURE line ~255). This note does not change
that decision.

**Option for the owner (not a decision):** for a single-campus pilot, polling would meet the
need (offers last minutes, not seconds), adds no dependency and reuses the existing auth, rate
limits and tests; Socket.IO could follow when the pilot shows a need. Keeping the approved
Socket.IO plan is equally valid; it then needs, as the architecture says, JWT handshake auth,
and a pub/sub adapter once there is more than one server instance. Changing the approved choice
needs an explicit owner decision and an ADR.

## Test requirements

Each transition: allowed roles, ownership, 409 on concurrent transition, audit entry in the
same transaction, refusal when the donation is expired. Discovery: radius boundary, unverified
organisations excluded, no exact address before acceptance (Phase 4 privacy rule).

## Risks

- Exposing donor addresses too early (keep the Phase 4 rule: exact address only to the
  accepting collector).
- Timers without D17 cannot be audited consistently.
- Notification spam without rate limits per recipient.

**Correction (2026-12-22, finding DOC1):** an earlier version of this report listed the offer
model, offer timeouts and who assigns volunteers as open decisions, and proposed pickup states
(`pickup_assigned`, `picked_up`, `delivered`) inside Phase 5. That contradicted
`ARCHITECTURE.md` §4.3–4.4 and §13 and ADR-0005, which had already decided them and place
pickups in Phase 6. The sections above now follow the approved documents.

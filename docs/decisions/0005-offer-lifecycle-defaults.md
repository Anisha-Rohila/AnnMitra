# ADR-0005: Offer lifecycle defaults

- Status: Accepted (2026-12-20). Amended by
  [ADR-0016](0016-phase-5-human-tier-allocation-and-offers.md) (accepted 2026-12-27) for Phase 5
  only: no automatic next tier; an exhausted human tier becomes `unallocated` for admin, with
  attempts counted per `allocationRound`.
- Supersedes the earlier proposal of a 10-minute timeout, 5 attempts and 1.5× radius expansion.

## Decision
All values are stored in `SystemConfig` and editable by admins.

| Setting | Default |
|---|---|
| NGO/partner offer timeout | **5 minutes** |
| Max attempts per tier | **3** |
| Initial matching radius | **10 km** |
| Radius expansion | Disabled by default |
| Volunteer offer timeout | 5 minutes — **provisional** |
| Volunteer max attempts | 3 — **provisional** |
| Pickup no-show grace | 15 minutes — **provisional** |

**Provisional values.** The volunteer offer timeout, volunteer max attempts and no-show grace
period are configurable **assumptions**, not validated operational values. They mirror the
NGO/partner rule only as a starting point and must be reviewed with pilot data.
The NGO/partner timeout, attempts per tier and initial radius come directly from the
requirements.

- Offers are sequential by rank. On decline or timeout, the next feasible candidate is offered.
- After 3 attempts in a tier, the donation moves to the next tier
  (HUMAN → ANIMAL if enabled and eligible → SOIL). After SOIL is exhausted, it is escalated
  to admin as `unallocated`.
- Acceptance is a transaction with conditional updates, so concurrent accepts cannot both succeed.
- A sweeper runs every 30 s using atomic updates on indexed `expiresAt` fields.

## Consequences
- With 5-minute timeouts and 3 attempts, a tier resolves in at most about 15 minutes, which
  suits short safe windows for cooked food.

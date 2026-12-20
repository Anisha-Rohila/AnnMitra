# ADR-0006: Reliability scoring and pause rule

- Status: Accepted (2026-12-20)
- Supersedes the earlier proposal of restriction below 50 and suspension below 30.

## Decision

| Event | Δ |
|---|---|
| Starting score | 70 |
| On-time completion | +2 |
| Late completion | −3 |
| No-show | −8 |
| Timely decline | 0 |
| Offer timeout | 0 (recorded for monitoring) |

- Score is clamped to [0, 100] and applies to NGOs, volunteers and partners.
- Definitions:
  - **on-time** — handover completed within the agreed pickup window;
  - **late** — completed after window end but before the no-show cutoff;
  - **no-show** — accepted but not started by the cutoff (window end + grace). The grace period
    (default 15 min) is a **provisional, configurable assumption** (see ADR-0005).
- **Pause rule:** when a score crosses **below 60**, offers are paused for **3 days**
  (`pausedUntil`), a `ReviewCase` is opened and admins are notified.
  The pause lifts automatically; admins may lift it early or extend it.
  A further negative event while the score is still below 60 after a pause starts a new pause.
- Every change is written to `ReliabilityEvent` (append-only; never updated or deleted).
  `User.reliabilityScore` is a cached value that can be recomputed from the events.
- Reliability is also the `R` factor (`score / 100`) in allocation.

## Consequences
- Every score is explainable from its event history.
- Tests must cover each delta, clamping, the threshold crossing, auto-lift and re-pause.

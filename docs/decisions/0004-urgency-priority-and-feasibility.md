# ADR-0004: Urgency split — donation priority vs candidate feasibility

- Status: Accepted (2026-12-20)

## Context
The allocation score is `0.30·D + 0.25·C + 0.20·U + 0.15·R + 0.10·N`. Urgency as a property
of the donation would be identical for every candidate and could not affect ranking.

## Decision
Urgency is split into two separate concepts:

1. **Donation priority** (queue order, not in the score): donations awaiting allocation are
   processed in ascending order of remaining safe time (`safeUntil − now`).
2. **Candidate feasibility** (the `U` factor in the score):

   ```
   T_safe   = (safeUntil − now) in minutes
   T_eta    = (distanceKm / avgSpeedKmh) × 60
   T_buffer = handlingBufferMinutes
   U        = clamp((T_safe − T_eta − T_buffer) / T_safe, 0, 1)
   ```

   **Definitions and units.** All three terms are **durations in minutes**, never timestamps.

   | Term | Meaning | Unit | Derived from |
   |---|---|---|---|
   | `T_safe` | **Remaining safe-time duration**: time left between *now* and the donation's `safeUntil`. A duration, **not** an absolute timestamp. | minutes | `safeUntil` (UTC timestamp) minus current server time (UTC), converted from milliseconds to minutes |
   | `T_eta` | Estimated travel time from the candidate to the pickup location | minutes | `distanceKm` (km, straight-line via `$geoNear`) ÷ `avgSpeedKmh` (km/h) × 60 |
   | `T_buffer` | Handling allowance for loading, handover and OTP checks | minutes | `handlingBufferMinutes` (config) |

   **Edge cases.**
   - If `T_safe ≤ 0`, the donation has already expired. It is never scored; it goes to expiry
     handling. This also prevents division by zero.
   - Candidates with `T_safe − T_eta − T_buffer ≤ 0` are **infeasible** and removed by the hard
     filter before scoring.

- Feasibility is recomputed before every offer attempt, because `T_safe` shrinks as time passes.
- `avgSpeedKmh` (default 20 km/h) and `handlingBufferMinutes` (default 15 min) are
  **provisional, configurable assumptions**. They have **not** been validated against real
  pickups and must be reviewed with pilot data from CEC Landran before being treated as
  operational values.

## Consequences
- Near-expiry food reaches only candidates who can realistically collect it in time.
- If no candidate is feasible, the tier is skipped immediately rather than wasting attempts.

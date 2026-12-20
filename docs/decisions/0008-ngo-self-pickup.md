# ADR-0008: Optional NGO self-pickup

- Status: Accepted (2026-12-20)

## Decision
- A **verified** NGO may choose to collect an accepted donation itself instead of having a
  volunteer assigned.
- `Pickup.carrierType` is `volunteer` or `ngo_self`; `Pickup.carrier` is the collecting user.
- Self-pickup follows the **same** rules as volunteer pickup:
  condition checklist, pickup and delivery OTP verification, proof photos, and reliability
  events (on-time / late / no-show) credited to the NGO.
- A failed checklist during self-pickup triggers the same rerouting as a volunteer rejection.

## Consequences
- Pickup logic is written once and reused for both carrier types.

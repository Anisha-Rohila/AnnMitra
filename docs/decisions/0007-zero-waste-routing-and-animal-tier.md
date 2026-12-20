# ADR-0007: Zero-waste routing and animal-tier gating

- Status: Accepted (2026-12-20)

## Decision
- Routing order: **HUMAN (verified NGOs) → ANIMAL (animal shelters) → SOIL (compost partners)**.
- **The animal tier is disabled** unless at least one `AnimalFoodRule` is active and records a
  qualified veterinarian's name, registration number, qualification, approval date and
  review date. `animalTier.enabled` is derived from that, not set manually.
- Food is **never** routed to animals without an active, approved rule.
- The rule engine is **fail-closed**: if any field a rule needs is missing or unknown, the
  food is not eligible.
- Spoilage indicators on the condition checklist always skip the animal tier.
- Rules have versions. A rule past its review date becomes inactive until re-approved.
- Every tier change writes one append-only `WasteRoute` record (from, to, reason, decidedBy,
  rule + version if applied, destination, kg).

## Consequences
- Until a veterinarian approves rules, food not taken by NGOs goes directly to compost.
- Donations must carry structured ingredient flags so rules can be evaluated.

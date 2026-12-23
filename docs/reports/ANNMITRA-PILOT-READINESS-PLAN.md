# Pilot readiness plan (2026-12-22)

**Proposal for the owner. No organisation or person has been contacted; nothing is
configured.** Operational checklist details: `docs/phases/PHASE-4-PLAN.md` §41.6.

## Scorecard

| Area                         | Status                                       |
| ---------------------------- | -------------------------------------------- |
| Onboarding and verification  | Verified (automated tests, both runtimes)    |
| Donation posting             | **Blocked by approval** (declaration, rules) |
| Offers and acceptance        | Not implemented (Phase 5)                    |
| Volunteer assignment, pickup | Not implemented (Phase 6)                    |
| Accessibility                | Automated checks pass; screen-reader pass not done |
| Security                     | Code review + tests; no penetration test     |
| Infrastructure               | Not configured                               |
| CI                           | Workflow exists; not run for this branch     |

## Proposed pilot scope (for decision)

One campus (the configured pilot, CEC Landran), a small number of verified donors and NGOs,
English UI, packaged and cooked categories only once their rules are approved, manual
coordination of pickups until Phase 6 (pickups and carrier assignment).

## Responsibilities (roles to be filled by the owner)

| Responsibility                          | Owner role            |
| --------------------------------------- | --------------------- |
| Declaration wording, legal review       | Owner + legal adviser |
| Food-safety rules (C2–C4) and activation | Owner + food-safety adviser |
| Organisation and volunteer verification | Admin                 |
| Infrastructure, backups, monitoring     | Technical operator    |
| User support                            | Support contact       |

## Entry criteria

1. Declaration approved and published in code; at least one cited rule active.
2. CI green on Node 22; MongoDB replica set; Cloudinary private folder tested live.
3. Backup restore rehearsed; alerts on the donation failure events.
4. Real-phone photo test (Android, iPhone JPEG).
5. Screen-reader pass on the donor screens.

## Test scenarios (acceptance)

Donor posts a listing with photos; refused cases show the right message (no rule, past use-by,
HEIC photo); donor cancels; listing expires (only after D17); NGO and volunteer verification
end to end; account and session revocation.

## Failure procedures and rollback

Use the runbooks in `ANNMITRA-OBSERVABILITY-RUNBOOK.md`. To stop posting immediately:
deactivate the active rule(s) in the admin screen (posting then fails closed). Code rollback:
redeploy the previous build; patches 6 → 7 → 3 reverse with `git apply -R`; no migrations.

## Training

Admins: verification and rule screens. Donors: what the declaration means, photo tips, that
AnnMitra does not check food. Support: common error codes.

**Correction (2026-12-22, finding DOC2):** an earlier version listed pickup under Phase 5 and
proposed manual pickup coordination "until Phase 5". Pickups are Phase 6 (`ARCHITECTURE.md`
§13).

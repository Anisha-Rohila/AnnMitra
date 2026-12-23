# Workflow completeness (2026-12-22)

Classification uses only routed pages (`client/src/app/routes.jsx`) and mounted routes
(`ANNMITRA-API-INVENTORY.md`). Statuses: **Routed** (UI + API, tested), **API-only**,
**UI preview only**, **Blocked by approval**, **Not implemented**.

## Donor

| Step                     | Status                  | Evidence / note                                                         |
| ------------------------ | ----------------------- | ----------------------------------------------------------------------- |
| Register, verify email   | Routed                  | `/register`, `/verify-email`; Phase 1 tests                             |
| Organisation (optional)  | Routed                  | `/organization`, `/organizations/me*`                                   |
| Post food                | **Blocked by approval** | `/donations/new` renders the form, posting closed: no declaration, no active rule, no submit path |
| My listings, cancel      | Routed                  | `/donations/mine`; real listings can only exist once posting opens      |
| Data export              | API-less (service only) | `exportMine` not mounted: retention decision                            |

## NGO

| Step                         | Status          | Note                                                       |
| ---------------------------- | --------------- | ---------------------------------------------------------- |
| Register, organisation, documents, submit for verification | Routed | `/organization`; admin decides                 |
| Receive offers (allocation)  | Not implemented | Phase 5 (ranked offers, ADR-0005)                          |
| Accept / decline offers      | Not implemented | Phase 5 (offer lifecycle decided in ADR-0005)              |
| Collection (self-pickup)     | Not implemented | Phase 6 (ADR-0008)                                         |

## Volunteer

| Step                         | Status          | Note                                                     |
| ---------------------------- | --------------- | -------------------------------------------------------- |
| Register, ID documents, verification status | Routed | `/verification`; admin decides               |
| Availability, assignment     | Not implemented | Phase 6 (carrier assignment, `ARCHITECTURE.md` §4.4)     |
| Pickup coordination          | UI preview only | `LivePickupPreview` with sample data, not routed; Phase 6 |

## Partner

| Step                                      | Status          | Note                                              |
| ----------------------------------------- | --------------- | ------------------------------------------------- |
| Register, organisation onboarding, verification | Routed    | same organisation flow as NGO                      |
| Operational responsibilities              | Not implemented | no partner-specific route exists beyond onboarding |

## Admin

| Step                              | Status                  | Note                                                          |
| --------------------------------- | ----------------------- | ------------------------------------------------------------- |
| Verification queue and decisions  | Routed                  | `/admin/verifications`, organisation and volunteer detail     |
| Pilot settings                    | Routed                  | `/admin/settings`                                             |
| Food-safety rule administration   | Routed                  | `/admin/food-safety-rules`; activation needs an approval reference (none given) |
| User management (suspend, roles)  | Not implemented         | no admin route changes standing or role                       |
| Audit review                      | Not implemented (UI/API) | audit entries are written; no read route                      |
| Operational monitoring            | Not implemented         | health endpoint only                                           |

## Summary

All onboarding and verification flows work end to end. The food movement itself (posting,
offers, acceptance, pickup) is either blocked by owner/legal decisions (posting) or belongs
to Phase 5 (allocation, offers, acceptance) and Phase 6 (volunteer assignment, pickup). No
button in the routed UI pretends to work:
Post food's submit is disabled with a stated reason, and the live pickup preview is not routed.

**Correction (2026-12-22, finding DOC2):** an earlier version said the offer lifecycle was
undecided and placed volunteer availability and pickups in Phase 5. ADR-0005 (Accepted) decides
the offer lifecycle, and `ARCHITECTURE.md` §13 places pickups and carrier assignment in Phase 6.

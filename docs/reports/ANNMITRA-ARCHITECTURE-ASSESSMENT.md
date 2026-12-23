# Architecture assessment (2026-12-22)

Scope: `server/src`, `client/src`, `shared/src` on branch `phase-4` (working tree, HEAD
`a91d862`). Method: scripted import-graph and size scans plus manual reading. Status labels:
**Verified** (measured or tested), **Inspection** (read, not tested), **Recommendation only**.

## Summary

The codebase has a clear three-package structure (client, server, shared), no import cycles, a
single error format and consistent dependency injection on the server. No P0 or P1
architecture defect was found. The findings below are P2/P3 maintainability items; none was
changed, because Phase 4 is frozen and none is a demonstrable defect.

## Measurements (Verified)

| Check                                        | Result                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Relative-import cycles (all three packages)  | **0** (script over every non-test `.js`/`.jsx`)                                          |
| Server ↔ client imports                      | none; both use `@annmitra/shared` only                                                    |
| Error response writers                       | `middlewares/errorHandler.js`, plus the 429 handler in `rateLimits.js` with the same shape |
| Mounted API routes                           | 50: 49 under `/api/v1` plus health (see `ANNMITRA-API-INVENTORY.md`)                     |
| Routed client pages                          | 21 paths including `*` (`client/src/app/routes.jsx`)                                    |

Largest non-test source files (lines): `DonationForm.jsx` 533, `donation.service.js` 466,
`config/env.js` 404, `locales/en.js` 396, `verification.service.js` 307, `OrganizationPage.jsx`
307, `session.service.js` 304, `shared/src/donations/schemas.js` 301,
`credentials.service.js` 296, `scripts/seedAdmin.js` 289.

## Findings

| ID  | Pri | Where                                                        | Finding                                                                                                   | Recommendation                                                                  |
| --- | --- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A1  | P3  | `server/src/modules/users/users.routes.js` (imports `User`)  | The only route file that queries a model directly (`User.findById` for `/users/me`); others call services | Move into a users service when that module next changes                         |
| A2  | P2  | `client/src/features/donations/DonationForm.jsx` (533 lines) | Largest component: sections, review panel and submit gating in one file                                   | Split sections into files when posting is connected (not now: frozen)          |
| A3  | P3  | `donation.service.js` (466 lines)                            | Create, list, read, cancel, photos, export and orphan helpers in one factory                              | Acceptable; split only if Phase 5 adds more donation operations                 |
| A4  | P3  | `SafetyCheckResult.jsx`, `LivePickupPreview.jsx`             | Not imported by any routed page                                                                           | Intentional: kept for later phases (preview is unrouted by decision); keep      |
| A5  | P2  | Donation UI text                                             | Phase 4 copy lives in `features/donations/copy.js`, not i18n keys (PHASE-4-PLAN §12)                      | Move to i18n when approved translations exist                                   |
| A6  | P3  | API documentation                                            | No OpenAPI spec; contracts live in phase docs and tests                                                   | Hand-written spec later; no new dependency needed for a static file             |

## Strengths (Inspection, with test evidence where noted)

- Services receive their dependencies (`createDonationService({ photoStore, processPhoto, audit,
  … })`, `createFoodSafetyRuleService({ audit })`), which is why storage failures, sharp and
  clocks are testable without mocks of modules.
- Shared package holds the validation schemas used by both sides (`shared/src/donations/schemas.js`),
  so client and server validate with the same Zod schemas.
- Config is validated once at startup (`config/env.js`, Zod) and production refuses to start
  without required settings (tested in `env` tests; Cloudinary required in production).
- Background work (expiry) exists only as callable functions; nothing schedules it (D17).

**Correction (2026-12-22, finding B2):** an earlier version of this report said 47 routes. A
route-by-route check against the code found 50: 49 under `/api/v1` plus `GET /api/health`.

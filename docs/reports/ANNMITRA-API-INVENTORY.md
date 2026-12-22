# API inventory (2026-12-22)

Source: route files under `server/src/modules/*/` and `server/src/app.js` (extracted by script;
50 routes: 49 under `/api/v1` plus `GET /api/health`). Prefix `/api/v1` except health. Every
error is `{ error: { code, details? } }`
(`errorHandler.js`; the only other writer is the 429 handler in `rateLimits.js`, same shape).
Global: helmet headers, CORS allowlist, per-IP API limiter, JSON body limit, cookie parser
(`app.js` 143–198). No OpenAPI file exists; generating one needs a new dependency or a
hand-written spec (recommendation only).

Legend: **Auth** — none / cookie (refresh cookie + `Origin` check) / bearer. **Verified email**
— `requireVerifiedEmail`. Status: all routes below are **Verified** (mounted and covered by
integration tests) unless noted.

## Public

| Method | Path                         | Auth   | Limits                  | Notes                                       |
| ------ | ---------------------------- | ------ | ----------------------- | ------------------------------------------- |
| GET    | `/api/health`                | none   | —                       | 200 / 503 by DB state (readiness)           |
| GET    | `/config/public`             | none   | API                     | published locales, pilot name               |
| POST   | `/auth/register`             | none   | auth IP                 |                                             |
| POST   | `/auth/verify-email`         | none   | auth IP                 |                                             |
| POST   | `/auth/resend-verification`  | none   | auth IP, email action   |                                             |
| POST   | `/auth/login`                | none   | auth IP, per account    |                                             |
| POST   | `/auth/forgot-password`      | none   | auth IP, email action   | same response whether or not the email exists |
| POST   | `/auth/reset-password`       | none   | auth IP                 |                                             |
| POST   | `/auth/refresh`              | cookie | API                     | rotation + reuse detection                  |
| POST   | `/auth/logout`               | cookie | API                     |                                             |

## Any signed-in role (bearer)

| Method | Path                    | Extra                                  |
| ------ | ----------------------- | -------------------------------------- |
| POST   | `/auth/logout-all`      |                                        |
| GET    | `/auth/me`              |                                        |
| POST   | `/auth/change-password` | `Origin` check, per-user limit         |
| GET    | `/auth/sessions`        | own sessions only                      |
| DELETE | `/auth/sessions/:id`    | own sessions only                      |
| GET    | `/users/me`             |                                        |
| PATCH  | `/users/me`             | schema-validated                       |

## Role-specific

| Method | Path                                            | Roles                 | Ownership / extra                          |
| ------ | ----------------------------------------------- | --------------------- | ------------------------------------------ |
| GET    | `/organizations/me`                             | NGO, partner, donor   | own; `200 { organization: null }` if none  |
| POST   | `/organizations/me`                             | NGO, partner, donor   | verified email; schema per type            |
| PATCH  | `/organizations/me`                             | NGO, partner, donor   | verified email                             |
| POST   | `/organizations/me/documents`                   | NGO, partner, donor   | verified email, upload limit               |
| GET    | `/organizations/me/documents/:documentId`       | NGO, partner, donor   | own                                        |
| DELETE | `/organizations/me/documents/:documentId`       | NGO, partner, donor   | verified email, own                        |
| POST   | `/organizations/me/submit`                      | NGO, partner, donor   | verified email                             |
| POST   | `/users/me/id-verification/documents`           | volunteer             | verified email, upload limit               |
| GET    | `/users/me/id-verification/documents/:documentId` | volunteer           | own                                        |
| DELETE | `/users/me/id-verification/documents/:documentId` | volunteer           | verified email, own                        |
| POST   | `/users/me/id-verification/submit`              | volunteer             | verified email                             |
| GET    | `/food-safety-rules`                            | donor                 | active rules, summary fields only          |
| POST   | `/donations`                                    | donor                 | verified email, upload limit; **refused until declaration + rule** |
| GET    | `/donations/mine`                               | donor                 | own; `page`, `status`; 20 per page         |
| GET    | `/donations/:id`                                | donor, admin          | donor: own (else 404)                      |
| POST   | `/donations/:id/cancel`                         | donor                 | verified email, own; 409 on conflict       |
| GET    | `/donations/:id/photos/:photoId`                | donor, admin          | donor: own (else 404)                      |

## Admin (`authenticate, authorize(ADMIN)` on the router)

| Method | Path                                                 | Notes                             |
| ------ | ---------------------------------------------------- | --------------------------------- |
| GET    | `/admin/overview`                                    | pending organisation and volunteer counts |
| GET    | `/admin/organizations`                               | query-validated list              |
| GET    | `/admin/organizations/:id`                           |                                   |
| POST   | `/admin/organizations/:id/verification`              | decision, audited, emails owner   |
| GET    | `/admin/organizations/:id/documents/:documentId`     |                                   |
| GET    | `/admin/volunteers`                                  | query-validated list              |
| GET    | `/admin/volunteers/:id`                              |                                   |
| POST   | `/admin/volunteers/:id/verification`                 | decision, audited                 |
| GET    | `/admin/volunteers/:id/documents/:documentId`        |                                   |
| GET    | `/admin/config`                                      | system config                     |
| PUT    | `/admin/config/:key`                                 | schema-validated, audited         |
| GET    | `/admin/food-safety-rules`                           | `?active=true\|false`             |
| POST   | `/admin/food-safety-rules`                           | create inactive rule              |
| POST   | `/admin/food-safety-rules/:id/versions`              | new inactive version              |
| POST   | `/admin/food-safety-rules/:id/activate`              | binding citation + approval reference |
| POST   | `/admin/food-safety-rules/:id/deactivate`            |                                   |

## Not exposed (service functions only)

Donor export (`exportMine`), orphan-photo report (`findOrphanPhotos`), expiry runner — **Not
implemented as routes** by decision (retention, D17).

## Contract notes

- Donation responses: exact field sets are pinned by the "API contract" test in
  `donations.test.js`; client fields used (`items`, `page`, `pageSize`, `total`, `serverTime`,
  `donation.*`) are all present.
- Idempotency: `POST /donations` honours `Idempotency-Key`; CORS allows that header (patch 2).
- Pagination: only `/donations/mine` and the admin lists paginate; other lists are per-user and
  small (sessions, documents).

**Correction (2026-12-22, finding B2):** an earlier version of this report said 47 routes. A
route-by-route check against the code found 50: 49 under `/api/v1` plus `GET /api/health`. The
table below always listed all 50; only the count in this paragraph was wrong.

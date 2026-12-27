# AnnMitra — Architecture

Status: **Approved in principle — 2026-12-20.** Phase 0 (project foundation) is implemented.
Phase 1 is approved ([phases/PHASE-1.md](phases/PHASE-1.md)). Phases 2 and 3 are approved
([phases/PHASE-2.md](phases/PHASE-2.md), [phases/PHASE-3.md](phases/PHASE-3.md));
[ADR-0014](decisions/0014-phase-2-3-client-and-verification.md) (accepted) amends §8 and §11.
Scope: [REQUIREMENTS.md](REQUIREMENTS.md). Rationale: [decisions/](decisions/README.md).

---

## 1. System overview

```
┌──────────────────────────────┐         HTTPS (REST, JSON)          ┌───────────────────────────────┐
│  client/  React 18 + Vite    │ ──────────────────────────────────► │  server/  Node.js + Express   │
│  PWA · Tailwind · TanStack Q │ ◄────────── Socket.IO (WSS) ─────── │  modules · services · jobs    │
│  Zustand · RHF+Zod · Leaflet │                                     │  Socket.IO · sweeper          │
└──────────────┬───────────────┘                                     └───────┬───────────┬───────────┘
               │ map tiles                                                   │           │
               ▼                                                             ▼           ▼
        OpenStreetMap                                              MongoDB Atlas    Cloudinary / SMTP
                                                                   (replica set,     (images, docs,
                                                                    transactions)     email)
```

> **Phase 5 (ADR-0016, accepted 2026-12-27; implementation uncommitted):** Socket.IO is
> **deferred**. Phase 5 clients poll REST every 15 seconds and notifications carry ids only. No
> sweeper or job is scheduled: the allocator, offer timeout and expiry are callable functions
> (tests and the manual `npm run allocation:run -w server`, refused in production) until the
> owner authorises scheduling.

- **Monorepo** with npm workspaces: `client/`, `server/`, `shared/`.
- `shared/` (ES modules) holds roles, status enums, config keys and Zod schemas used by
  both client and server.
- Server layering per module: **routes → controller (HTTP only) → service (business rules) → model**.
- All times stored in UTC; displayed in `Asia/Kolkata`.

## 2. Roles and access control

| Role | Verification | Capabilities |
|---|---|---|
| Donor | Email + phone; food businesses add FSSAI licence/registration | Create listings, OTP handover, own impact |
| NGO | Admin document verification | Receive/accept/decline offers, optional self-pickup, confirm receipt, safety reports |
| Volunteer | Email + phone + admin ID check | Pickup offers, condition checklist, OTP handovers |
| Partner (`animal_shelter` / `compost`) | Admin document verification | Receive tier-2/tier-3 offers, confirm receipt |
| Admin | Seed script only | Verification, safety and animal rules, review queues, config, analytics, audit |

Two-layer authorization on every protected request:
1. **Role gate** — `authorize(...roles)` middleware on the route.
2. **Ownership/state gate** — in the service (e.g. only the addressed NGO may accept a
   pending offer; only the assigned carrier may mark a pickup `picked_up`).

## 3. Zero-waste chain (People → Animals → Soil)

```
Donation listed ── FoodSafetyRule validation ──► Tier HUMAN (verified NGOs)
                                                    │ still human-safe, but 3 attempts exhausted /
                                                    │ no feasible NGO / NGO rejection / excess /
                                                    │ admin
                                                    ▼
                                       Tier ANIMAL — only food still safe for people, only if
                                       the animal tier is ENABLED, a fresh safety re-check passes
                                       and an active vet-approved AnimalFoodRule passes
                                       (fail-closed)
                                                    │ not human-safe at any point (checklist
                                                    │ failed / safe-until passed): skips ANIMAL;
                                                    │ also: not eligible / 3 attempts exhausted
                                                    ▼
                                       Tier SOIL (compost partners; only if confirmed
                                       compostable and free from relevant contamination)
                                                    │ not compostable / 3 attempts exhausted
                                                    ▼
                                       Appropriate disposal, escalated to admin
                                       (status `unallocated`)

Every tier change ⇒ one append-only WasteRoute record.
```

- Phasing (owner decision 2026-12-26): Phase 5 implements only Tier HUMAN; an exhausted human tier
  becomes `unallocated` for admin, with no automatic next tier, and a failed safety re-check becomes
  `review_required` (ADR-0016, accepted 2026-12-27). The ANIMAL, SOIL and disposal steps are
  Phase 7.
- Owner-confirmed direction (2026-12-26, REQUIREMENTS §2; not implemented): the animal tier is an
  alternative channel for **human-safe** food only; food unsafe for people never goes to animals.
  The diagram was corrected on that date (it had routed "checklist failed / safe-until passed" food
  to the animal tier). Street animals and responsible local feeders are a direction, not a model
  yet (PHASE-5-PLAN §13).
- **Animal tier is disabled** until at least one AnimalFoodRule is active with a qualified
  veterinarian's name, registration number, approval date and review date (ADR-0007).
- **Fail-closed rule engine:** any required donation field unknown ⇒ not eligible.
- Spoilage indicators on the checklist (mould, off smell, damaged packaging) ⇒ skip animal tier.
- Donations carry structured **ingredient flags** (admin-managed list) so rules can be evaluated.

## 4. Smart allocation

### 4.1 Donation priority (queue order)
Donations awaiting allocation are processed in ascending order of **remaining safe time**
(`safeUntil − now`). Least time left goes first.

### 4.2 Candidate scoring

`score = 0.30·D + 0.25·C + 0.20·U + 0.15·R + 0.10·N` (weights admin-configurable; each factor ∈ [0,1])

| Factor | Definition |
|---|---|
| D Distance | `1 − min(km / radiusKm, 1)` — straight-line via `$geoNear` |
| C Capacity | `min(remainingCapacityToday / donationServings, 1)` (partners: kg) |
| U Feasibility | `clamp((T_safe − T_eta − T_buffer) / T_safe, 0, 1)`. All terms are durations in **minutes** (see below) |
| R Reliability | `reliabilityScore / 100` |
| N Need | beneficiaries ÷ servings received in last 7 days, min-max normalised across candidates (NGO tier). Partners: N = 0.5 neutral |

**Feasibility terms (all durations in minutes, never timestamps):**

| Term | Definition | Unit |
|---|---|---|
| `T_safe` | **Remaining safe-time duration** = `safeUntil` (UTC timestamp) − current server time (UTC), converted to minutes. A duration, not an absolute timestamp. | minutes |
| `T_eta` | `distanceKm` (km) ÷ `avgSpeedKmh` (km/h) × 60 | minutes |
| `T_buffer` | `handlingBufferMinutes` (config) | minutes |

If `T_safe ≤ 0`, the donation is expired and is never scored (this also avoids division by zero).
`avgSpeedKmh` and `handlingBufferMinutes` are **provisional assumptions** (§10). Full detail: ADR-0004.

**Hard filters before scoring:** verified; not paused/suspended; within radius; accepts the
current tier; dietary/category compatibility; **feasible** (`T_safe − T_eta − T_buffer > 0`).
If the filter leaves no candidates, the tier is skipped immediately.

### 4.3 Offer lifecycle

- Offers are **sequential**: rank 1 first; on decline/timeout, next rank.
- Feasibility and filters are **recomputed before every attempt** (time is passing).
- On tier exhaustion ⇒ next tier (§3). Radius expansion is **off by default** (configurable).
  **Phase 5 (ADR-0016 decision 2):** human tier only; exhaustion makes the donation
  `unallocated` for admin view, with **no** automatic next tier. Attempts are counted per
  `allocationRound` (decision 19).
- Acceptance runs in a **MongoDB transaction** with conditional updates (no double-accept).
- A **sweeper** (every 30 s) processes expired offers, expired donations and pickup no-shows
  with atomic `findOneAndUpdate` on indexed time fields — restart-safe and multi-instance safe.

### 4.4 Carrier assignment
After an NGO/partner accepts:
- **Self-pickup (NGO option):** the NGO may choose to collect itself. Same checklist, OTP,
  proof and reliability rules as volunteers (ADR-0008).
- **Volunteer:** volunteers scored with the same formula (C = vehicle capacity,
  N = workload balance, U = feasibility to reach donor before window end).
- **Reassignment:** volunteer no-show (window end + grace) ⇒ −8, next volunteer offered.
  NGO cancellation after acceptance ⇒ allocation resumes from next candidate.

## 5. Reliability

| Event | Δ |
|---|---|
| Initial | 70 |
| On-time completion | +2 |
| Late completion | −3 |
| No-show | −8 |
| Timely decline | 0 |
| Offer timeout | 0 (recorded) |

- Score clamped to [0, 100]. Applies to NGOs, volunteers and partners.
- **On-time** = handover completed within the agreed pickup window; **late** = after window
  end but before no-show cutoff; **no-show** = accepted but not started by cutoff.
- **Pause rule:** when a score **crosses below 60**, offers are paused for **3 days**, an admin
  review case is opened, and admins are notified. The pause lifts automatically after 3 days;
  admins may lift early or extend. A further negative event while still below 60 after the pause
  starts a new pause.
- Every change is a **ReliabilityEvent** (append-only). Offer timeouts are recorded with Δ 0
  for monitoring.

## 6. Food safety

- Required on every listing: preparedAt, **safeUntil** (live countdown), storage condition,
  diet type, allergens, ingredient flags, servings + estimated kg, ≥ 1 photo, safety
  declaration (stored with version + timestamp).
- **FoodSafetyRule** (admin-managed): max hours per category × storage. Server rejects listings
  where safeUntil is past/over the limit, or the pickup window ends after safeUntil.
- Automatic expiry by the sweeper ⇒ routing per §3, parties notified.
- **Condition checklist** at pickup (volunteer or NGO self-pickup). Failure ⇒ reject + reroute.
- **Reports** (safety, quality, no-show, conduct) ⇒ admin review queue; repeat safety reports flag donors.
- UI copy: "donor-declared"; "AnnMitra does not inspect or certify food safety".
- **FSSAI:** default rule values are set only after reading the official text of the
  FSS (Recovery and Distribution of Surplus Food) Regulations, 2019 and later amendments
  (ADR-0011). Done before Phase 4.
  - The findings and proposed rules are in
    [ADR-0015](decisions/0015-phase-4-food-safety-and-donations.md) (**proposed**, not accepted).
    The regulations set no hour limits. No rule is active or seeded until the owner approves it
    individually, and until then posting fails closed.

## 7. UI/UX

- **Tokens:** primary `#C2541C`, panel `#FFE9D2`, surface `#FFF8F0`, ink `#2A1D14`,
  plus `primary-700 #9E4316` for small text/links (contrast — ADR-0010).
- **Fonts (self-hosted, @fontsource):**
  en — Baloo 2 / Inter; hi — Baloo 2 / Noto Sans Devanagari; pa — Baloo Paaji 2 / Noto Sans Gurmukhi.
- **Motion:** Framer Motion; `MotionConfig reducedMotion="user"` + Tailwind `motion-safe:`.
- **i18n:** react-i18next; server returns error codes, client translates. Only **published**
  locales appear in the language switcher (ADR-0009). Initially `['en']`.
- **Voice input:** Web Speech API (`en-IN`, `hi-IN`, `pa-IN`); mic button rendered only when
  supported; privacy note shown.
- **PWA:** vite-plugin-pwa, manifest, install prompt, offline shell; no caching of personal API data.
- **Accessibility:** WCAG 2.2 AA target, keyboard paths, visible focus, ≥ 44 px targets,
  map list-view alternative, axe checks in tests.
- **Role dashboards:** donor, NGO, volunteer, partner, admin.

## 8. Data models

| Model | Key fields | Indexes |
|---|---|---|
| User | name, email (normalised), phone (E.164, not unique until phone verification exists), passwordHash, passwordChangedAt, role, partnerType?, organization, language, location, reliabilityScore, standing, pausedUntil, badges[], vehicleCapacityKg, isEmailVerified, idVerification? (volunteers) | email unique, location 2dsphere, role+standing, idVerification.status+submittedAt (volunteers only) |
| Organization | name, type, registrationNo, fssaiNo, owner, verification{status, documents[], submittedAt, reviewedAt, reviewedBy, rejectionReason}, address, location, dailyCapacityServings, beneficiaryCount, acceptsTiers[], dietaryAccepts[], selfPickupEnabled | owner unique, location 2dsphere, type+verification.status, verification.status+verification.submittedAt |
| Donation | donor, items[] (name, category, diet, ingredientFlags, qty), servings, estKg, allergens[], preparedAt, safeUntil, storage, photos[], declaration{version,at}, pickupWindow, location, status, currentTier. **Phase 5 (ADR-0016):** statuses add accepted, review_required, unallocated; fields allocationRound (≥ 1, default 1), acceptedAt, acceptedOrganization, reviewRequiredAt, unallocatedAt, lastAllocationAt;, matchedOrg | location 2dsphere, status+safeUntil |
| Offer | donation, tier, recipientType, recipientUser/Org, score, factors{D,C,U,R,N}, rank, attempt, status, expiresAt, respondedAt. **Phase 5 (ADR-0016 §5.1):** adds allocationRound, distanceKm, closedAt, closedReason, declineReason, declineNote; statuses open, accepted, declined, expired, withdrawn, closed_safety_review | status+expiresAt, donation; Phase 5: donation unique where status open, donation+organization+allocationRound |
| Pickup | donation, offer, carrierType (volunteer/ngo_self), carrier, destinationOrg, status, pickupOtpHash, deliveryOtpHash, checklist{}, proofPhotos[], stage timestamps, timeliness | carrier+status, status+windowEnd |
| WasteRoute | donation, fromTier, toTier, reason, decidedBy, animalRule+ruleVersion, destinationOrg, kg | donation, toTier+createdAt |
| AnimalFoodRule | species, allowedCategories[], forbiddenFlags[], maxHoursSincePrep, allowedStorage[], vet{name,regNo,qualification}, approvedAt, reviewBy, version, active | active+species |
| FoodSafetyRule | category, storage, maxHours, citation, version, active | category+storage |
| Report | type, reporter, subject, description, photos[], status, resolution, reviewedBy | status+type |
| Notification | user, type, i18nKey, params, link, readAt. **Phase 5 (ADR-0016 §10):** user, type, ref, donation, offer?, readAt — ids only; `ref` = offer id or `<donationId>:<allocationRound>` | user+readAt; Phase 5: user+type+ref unique, user+createdAt |
| AuditLog | actor?, action, entity, entityId, before?, after?, ip, createdAt — append-only: update and delete hooks throw | entity+entityId, actor, action+createdAt |
| ReliabilityEvent | user, event, delta, scoreAfter, ref (append-only) | user+createdAt |
| ReviewCase | subject user/org, reason (reliability_pause / safety_reports), status, notes, resolvedBy | status |
| Session | One document per refresh token, grouped by login into families: user, familyId, tokenHash, persistent ("Remember me"), expiresAt (7-day sliding), absoluteExpiresAt (30 days from login, same for the family), rotatedAt?, replacedBy?, revokedAt?, revokedReason?, lastUsedAt, userAgent, createdIp (ADR-0013) | tokenHash unique, familyId+rotatedAt+revokedAt, user+revokedAt, TTL absoluteExpiresAt |
| AuthToken | user, purpose (email_verification / password_reset), tokenHash, expiresAt, consumedAt? — single-use (ADR-0013) | tokenHash unique, TTL expiresAt, user+purpose |
| AwarenessTip | text{en,hi,pa}, reviewStatus per locale, active | active |
| SystemConfig | key, value, updatedBy (admin-configurable settings, §10) | key unique |

Donation, Offer and Pickup transitions go through one shared state-machine helper.

Organization keeps its verification data in the nested `verification` sub-document and has one
organisation per owner (ADR-0014 D7). User has `idVerification` (the same shape, volunteers
only) for the volunteer ID check. `acceptsTiers` is derived from the organisation type.

## 9. Security

Authentication follows ADR-0003 as refined by ADR-0013. The full Phase 1 contract is in
[phases/PHASE-1.md](phases/PHASE-1.md).

- **API paths and HTTP middleware:** application routes live under `/api/v1`. The Phase 0
  `GET /api/health` stays unversioned and unchanged. helmet applies app-wide. The CORS
  allowlist, cookie parsing, JSON body-size limit and rate limits apply to `/api/v1` only.
- **Passwords:** bcrypt cost 12 (a lower cost only when `NODE_ENV=test`). Policy: 8 characters
  to 72 UTF-8 bytes.
- **Access token:** a 15-minute JWT held in client memory, signed and verified with HS256 only.
  It carries `sub`, `sid` (session family) and `role`.
  - `authenticate` loads the session and user on every request, so revocation and suspension
    take effect immediately.
  - Authorisation always uses the role stored in the database; the `role` claim and any
    client-sent role are never trusted.
- **Refresh token:** a 256-bit random value stored as a SHA-256 hash.
  - Rotated on every use in a transaction; reuse of a rotated token revokes all of the user's
    sessions.
  - Lifetime: 7-day sliding, capped at 30 days from login. After that the user logs in again.
- **Refresh cookie:** `HttpOnly`, `Path=/api/v1/auth`, host-only.
  - `Secure` is always on in production.
  - `SameSite` is `Lax` by default, `Strict` is the only alternative, and `None` is rejected.
    Production must therefore serve the client and the API from the same site.
  - "Remember me" off: a browser-session cookie. On: a persistent cookie whose `Max-Age` equals
    the remaining server-side lifetime of that token.
  - Refresh, logout and change-password also check `Origin` against the allowlist.
- **Login:** email and password only. Phone login and SMS OTP wait for phone verification.
- **Password change:** requires the current password. It revokes every session, deletes
  outstanding password-reset links and opens a new session for the requesting device; of two
  concurrent changes only the first to commit succeeds. A password reset revokes every session.
- **Anti-enumeration:** register, resend-verification and forgot-password always return the
  same neutral `202`. Login returns one error code for an unknown email or a wrong password,
  with equal timing. Other users' session ids return 404 (PHASE-1 §4).
- **Suspended accounts:** login, refresh and every authenticated request return 403
  `ACCOUNT_SUSPENDED`; refresh also revokes that session (PHASE-1 §4).
- Single-use hashed tokens (AuthToken) for email verification and password reset.
- Zod validation on every route with unknown keys stripped; Mongoose `sanitizeFilter`.
- **Rate limits:**
  - Failed logins are limited per IP + normalised email.
  - Auth endpoints are also limited per IP across emails.
  - Email actions are limited per IP + email; change-password per user; all of `/api/v1` per IP.
  - Every limit is configurable by environment variable, and limiter keys are hashed.
  - The in-memory store is single-instance only. Production runs one API instance until a
    shared store is chosen. `TRUST_PROXY` must match the deployment.
- Uploads: type + size checked, stored on Cloudinary.
- Pickup and delivery handover OTPs (Phase 6) are hashed, short-lived and attempt-limited.
  They are not SMS authentication codes, which remain deferred.
- Socket.IO (deferred by ADR-0016 decision 7; Phase 5 polls REST every 15 seconds) would
  authenticate the handshake with the access JWT, reusing the Phase 1 token verifier and session
  check; per-user and per-role rooms.
- Exact addresses/phones revealed only to matched parties.
- Central error handler (no stack traces in production); pino logs without personal data.
- Secrets only in `.env` (git-ignored); env validated at startup.
- AuditLog (append-only) for admin actions, all status transitions and authentication events
  (registration, verification, login success and failure, token reuse, session revocation,
  password change and reset, admin seeding; PHASE-1 §6). It never stores passwords, hashes or
  tokens.

## 10. Admin-configurable settings (defaults)

| Key | Default | Source |
|---|---|---|
| allocation.weights | D .30 · C .25 · U .20 · R .15 · N .10 | Requirement |
| allocation.initialRadiusKm | 10 | Requirement |
| allocation.radiusExpansion | disabled | Decision |
| offers.timeoutMinutes (NGO/partner) | 5 | Requirement |
| offers.maxAttemptsPerTier | 3 | Requirement |
| volunteerOffers.timeoutMinutes | 5 | **Provisional assumption** |
| volunteerOffers.maxAttempts | 3 | **Provisional assumption** |
| feasibility.avgSpeedKmh | 20 (km/h) | **Provisional assumption** |
| feasibility.handlingBufferMinutes | 15 (min) | **Provisional assumption** |
| pickup.noShowGraceMinutes | 15 (min) | **Provisional assumption** |
| reliability.initial / deltas | 70 / +2 / −3 / −8 / 0 / 0 | Requirement |
| reliability.pauseThreshold / pauseDays | 60 / 3 | Requirement |
| animalTier.enabled | derived: true only with ≥ 1 active vet-approved rule | Requirement |
| i18n.publishedLocales | `['en']` | Requirement |
| pilot.name / center / serviceRadiusKm | CEC Landran / to be geocoded / to confirm | Requirement |

**Provisional assumptions** are starting values, editable by admins, and **not validated
operational values**. They must be reviewed against real pilot data (CEC Landran) before being
relied on. The admin settings screen will label them as provisional.

## 11. Technology

| Area | Choice |
|---|---|
| Language | JavaScript (ES modules) |
| Frontend | React 18, Vite, React Router 7 (ADR-0014 D1; was 6), TanStack Query 5, Zustand, React Hook Form + Zod, Tailwind CSS, Leaflet + OpenStreetMap, Socket.IO client (deferred in Phase 5, ADR-0016), Framer Motion, react-i18next, vite-plugin-pwa, Recharts |
| Backend | Node.js, Express, Mongoose, Socket.IO (deferred in Phase 5, ADR-0016), Multer + Cloudinary, Nodemailer, Zod, helmet, cors, express-rate-limit, bcrypt, jsonwebtoken, pino |
| Database | MongoDB Atlas (replica set — transactions) |
| Testing | Vitest, Supertest, mongodb-memory-server (replica-set mode), React Testing Library, axe, Playwright end-to-end (ADR-0014 D4) |
| Quality | ESLint, Prettier, GitHub Actions CI |

Data rule: production receives only reference data (rules, categories, tips). A `seed:dev`
script with clearly labelled sample data exists for local development and refuses to run when
`NODE_ENV=production`.

## 12. Folder structure

```
AnnMitra/
├── client/
│   ├── public/
│   └── src/
│       ├── app/                     # router, providers, RoleGuard, ErrorBoundary
│       ├── components/{ui,layout,map,voice}/
│       ├── features/
│       │   ├── auth/ donations/ offers/ pickups/
│       │   ├── organizations/ partners/ wasteRoutes/
│       │   ├── reliability/ impact/ badges/ tips/
│       │   ├── reports/ notifications/
│       │   └── admin/
│       ├── dashboards/{donor,ngo,volunteer,partner,admin}/
│       ├── i18n/locales/{en,hi,pa}/
│       ├── lib/ hooks/ stores/ styles/
│       └── main.jsx
├── server/
│   ├── src/
│   │   ├── config/                  # env, db, cloudinary, mailer, pilot
│   │   ├── modules/
│   │   │   ├── auth/ users/ organizations/
│   │   │   ├── donations/ foodSafety/
│   │   │   ├── allocation/          # priority.js, feasibility.js, scoring.js, allocator.service.js
│   │   │   ├── offers/ pickups/
│   │   │   ├── wasteRoutes/ animalFoodRules/
│   │   │   ├── reliability/ reviewCases/ impact/ badges/ tips/
│   │   │   ├── reports/ notifications/ audit/ systemConfig/ admin/
│   │   ├── middlewares/
│   │   ├── jobs/                    # sweeper
│   │   ├── realtime/
│   │   ├── utils/
│   │   ├── scripts/                 # seedAdmin, seedReference, seedDev
│   │   ├── app.js
│   │   └── server.js
│   └── tests/{unit,integration}/
├── shared/
├── docs/
├── .github/workflows/
├── .env.example
└── package.json
```

## 13. Roadmap (stop for approval after each phase)

| # | Phase | Key tests |
|---|---|---|
| 0 | Workspaces, lint/format, env validation, DB connect, health endpoint, CI | Env, health |
| 1 | Auth, 5-role RBAC, sessions, AuditLog base, rate limits | Auth flows, token reuse, RBAC/ownership, admin-signup block |
| 2 | Warm Saffron design system, layouts, motion, i18n (en published; hi/pa drafts), auth UI, dashboard shells, PWA | Components, axe |
| 3 | Organisations, documents, location picker, admin verification, SystemConfig admin | Verification permissions |
| 4 | FSSAI check → FoodSafetyRule, donations, photos, declaration, voice input, timer, auto-expiry | Safety validator, expiry, state machine |
| 5 | Allocation (priority, feasibility, scoring), Offers, timeouts, retries, notifications (15-second polling; Socket.IO deferred, ADR-0016) | Scoring, ordering, timeouts, race-free accept |
| 6 | Pickups (volunteer + NGO self-pickup), OTP, checklist, reassignment, reliability + pause rule | Reliability deltas, pause, no-show, OTP security |
| 7 | Zero-waste: AnimalFoodRule (vet gate), rule engine, WasteRoute, partner flows, compost | Fail-closed engine, tier gating |
| 8 | Reports, review queues, ReviewCase, donor flagging | Review permissions |
| 9 | Impact dashboards, badges, awareness tips | Aggregations, badge rules |
| 10 | Admin panel completion, analytics, audit viewer | Admin permissions |
| 11 | Hardening, a11y audit, performance, deployment, CEC Landran pilot onboarding | Full suite, E2E smoke |

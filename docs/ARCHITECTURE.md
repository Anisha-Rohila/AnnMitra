# AnnMitra — Architecture

Status: **Approved in principle — 2026-12-20.** No application code yet.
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
                                                    │ 3 attempts exhausted / no feasible NGO /
                                                    │ checklist failed / safe-until passed / admin
                                                    ▼
                                       Tier ANIMAL — only if animal tier ENABLED and an
                                       active vet-approved AnimalFoodRule passes (fail-closed)
                                                    │ otherwise / 3 attempts exhausted
                                                    ▼
                                       Tier SOIL (compost partners)
                                                    │ 3 attempts exhausted
                                                    ▼
                                       Escalated to admin (status `unallocated`)

Every tier change ⇒ one append-only WasteRoute record.
```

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
| User | name, email, phone, passwordHash, role, partnerType?, organization, language, location, reliabilityScore, standing, pausedUntil, badges[], vehicleCapacityKg, isEmailVerified | email unique, location 2dsphere, role+standing |
| Organization | name, type, registrationNo, fssaiNo, documents[], verificationStatus, verifiedBy/At, address, location, dailyCapacityServings, beneficiaryCount, acceptsTiers[], dietaryAccepts[], selfPickupEnabled | location 2dsphere, type+verificationStatus |
| Donation | donor, items[] (name, category, diet, ingredientFlags, qty), servings, estKg, allergens[], preparedAt, safeUntil, storage, photos[], declaration{version,at}, pickupWindow, location, status, currentTier, matchedOrg | location 2dsphere, status+safeUntil |
| Offer | donation, tier, recipientType, recipientUser/Org, score, factors{D,C,U,R,N}, rank, attempt, status, expiresAt, respondedAt | status+expiresAt, donation |
| Pickup | donation, offer, carrierType (volunteer/ngo_self), carrier, destinationOrg, status, pickupOtpHash, deliveryOtpHash, checklist{}, proofPhotos[], stage timestamps, timeliness | carrier+status, status+windowEnd |
| WasteRoute | donation, fromTier, toTier, reason, decidedBy, animalRule+ruleVersion, destinationOrg, kg | donation, toTier+createdAt |
| AnimalFoodRule | species, allowedCategories[], forbiddenFlags[], maxHoursSincePrep, allowedStorage[], vet{name,regNo,qualification}, approvedAt, reviewBy, version, active | active+species |
| FoodSafetyRule | category, storage, maxHours, citation, version, active | category+storage |
| Report | type, reporter, subject, description, photos[], status, resolution, reviewedBy | status+type |
| Notification | user, type, i18nKey, params, link, readAt | user+readAt |
| AuditLog | actor, action, entity, entityId, before, after, ip | entity+entityId, actor |
| ReliabilityEvent | user, event, delta, scoreAfter, ref (append-only) | user+createdAt |
| ReviewCase | subject user/org, reason (reliability_pause / safety_reports), status, notes, resolvedBy | status |
| Session | user, refreshTokenHash, userAgent, expiresAt (TTL), revokedAt | TTL expiresAt |
| AwarenessTip | text{en,hi,pa}, reviewStatus per locale, active | active |
| SystemConfig | key, value, updatedBy (admin-configurable settings, §10) | key unique |

Donation, Offer and Pickup transitions go through one shared state-machine helper.

## 9. Security

- bcrypt (cost 12); access token 15 min in memory; refresh token in httpOnly/Secure/SameSite
  cookie, rotated on use, stored hashed, reuse ⇒ revoke all sessions.
- Single-use hashed tokens for email verification and password reset.
- Zod validation on every route with unknown keys stripped; Mongoose `sanitizeFilter`.
- helmet, CORS allowlist, rate limits (strict on auth/OTP), body size limits.
- Uploads: type + size checked, stored on Cloudinary.
- OTPs hashed, short-lived, attempt-limited.
- Socket.IO JWT handshake; per-user and per-role rooms.
- Exact addresses/phones revealed only to matched parties.
- Central error handler (no stack traces in production); pino logs without personal data.
- Secrets only in `.env` (git-ignored); env validated at startup.
- AuditLog for admin actions and all status transitions.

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
| Frontend | React 18, Vite, React Router 6, TanStack Query 5, Zustand, React Hook Form + Zod, Tailwind CSS, Leaflet + OpenStreetMap, Socket.IO client, Framer Motion, react-i18next, vite-plugin-pwa, Recharts |
| Backend | Node.js, Express, Mongoose, Socket.IO, Multer + Cloudinary, Nodemailer, Zod, helmet, cors, express-rate-limit, bcrypt, jsonwebtoken, pino |
| Database | MongoDB Atlas (replica set — transactions) |
| Testing | Vitest, Supertest, mongodb-memory-server (replica-set mode), React Testing Library, axe |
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
| 5 | Allocation (priority, feasibility, scoring), Offers, timeouts, retries, Socket.IO notifications | Scoring, ordering, timeouts, race-free accept |
| 6 | Pickups (volunteer + NGO self-pickup), OTP, checklist, reassignment, reliability + pause rule | Reliability deltas, pause, no-show, OTP security |
| 7 | Zero-waste: AnimalFoodRule (vet gate), rule engine, WasteRoute, partner flows, compost | Fail-closed engine, tier gating |
| 8 | Reports, review queues, ReviewCase, donor flagging | Review permissions |
| 9 | Impact dashboards, badges, awareness tips | Aggregations, badge rules |
| 10 | Admin panel completion, analytics, audit viewer | Admin permissions |
| 11 | Hardening, a11y audit, performance, deployment, CEC Landran pilot onboarding | Full suite, E2E smoke |

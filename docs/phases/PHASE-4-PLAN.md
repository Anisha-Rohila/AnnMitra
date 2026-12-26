# Phase 4 implementation plan

Status: **Preparation only (2026-12-21). Not approved; no application code written.** This plan
orders the work specified in [PHASE-4.md](PHASE-4.md) (contracts, models, tests, acceptance) and
[ADR-0015](../decisions/0015-phase-4-food-safety-and-donations.md) (decisions). It repeats neither:
where they define something, this plan names the section. Every ADR-0015 §8 item is **owner
approval pending**; nothing here assumes an approval, and no batch activates or seeds a rule.

## 1. Reuse map (Phases 0–3, verified in the repository)

| Need in Phase 4                    | Existing module (reused unchanged unless noted)                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Auth, roles, verified email        | `server/src/middlewares/authenticate.js`; `authorize.js` (`authorize`, `requireVerifiedEmail`)       |
| Request validation, error envelope | `middlewares/validate.js`, `utils/AppError.js`, `middlewares/errorHandler.js`                        |
| Rate limits                        | `middlewares/rateLimits.js` (`limiters.uploads`, `RATE_LIMIT_UPLOADS_PER_USER`)                      |
| Audit in a transaction             | `modules/audit/audit.service.js` `recordAudit(..., { session })`, `audit.sanitize.js`                |
| Multipart parsing pattern          | `modules/verification/documents.js` (multer memory storage, limits, `safeFileName`)                  |
| Private storage                    | `config/storage.js` (`put`, `get`, `remove`; memory, disk, Cloudinary `authenticated`)               |
| Private download headers           | ADR-0014 headers: `Content-Disposition` helper in `documents.js`; CORS exposes it in `app.js`        |
| Service-area settings              | `modules/systemConfig/systemConfig.service.js` (`pilot.center`, `pilot.serviceRadiusKm`)             |
| Verified food business             | `modules/organizations/organization.model.js` (`verification.status`)                                |
| Shared constants and schemas       | `shared/src/{auth,organizations,profile}` pattern; `locationSchema`                                  |
| App wiring and test injection      | `server/src/app.js` `createApp({ storage, mountApiV1, ... })`                                        |
| Graceful shutdown                  | `server/src/server.js`, `utils/shutdown.js`                                                          |
| Transactions in tests              | `server/tests/globalSetup.js` (`MongoMemoryReplSet`), `tests/helpers/{db,auth,phase3}.js`            |
| Client data and forms              | `client/src/lib/{api,queries,zodForm,errors,format}.js`, `components/ui/{Button,Field,Feedback}.jsx` |
| Client routing and navigation      | `client/src/app/{routes,pages,guards}.jsx`, `components/layout/navigation.js`                        |
| Location input                     | `client/src/components/map/LocationPicker.jsx`                                                       |
| Client tests, accessibility        | `client/src/test/{renderApp.jsx,mockApi.js,axe.js}`                                                  |
| End-to-end stack                   | `client/e2e/stack.mjs` (in-process `createApp`, memory storage, `MongoMemoryReplSet`)                |

Not reusable as is: `detectDocumentType` accepts PDF and has no WebP or HEIC signature. Photos get
their own detection (batch 3); `documents.js` is not changed.

## 2. Batches in execution order

"Gate" is what must be decided before the batch starts. Items refer to ADR-0015 §8. No batch needs
item 2–6 or 9; those only decide what can be **used** outside tests. Complexity: S < 1 day, M 1–2
days, L 3–4 days.

| #   | Batch                            | Gate                  | Depends on | Complexity |
| --- | -------------------------------- | --------------------- | ---------- | ---------- |
| 0   | Owner decisions                  | —                     | —          | —          |
| 1   | Shared domain (pure)             | items 1, 7            | 0          | M          |
| 2   | Rules: model, service, admin API | items 1, 7            | 1          | M          |
| 3   | Photo pipeline and storage       | item 1 (adds `sharp`) | —          | M          |
| 4   | Donations API                    | item 1                | 1, 2, 3    | L          |
| 5   | Sweeper (auto-expiry)            | item 8 (D17)          | 4          | M          |
| 6   | Seed script (inserts nothing)    | items 7, 8            | 2          | S          |
| 7   | Client                           | item 1                | 2, 4       | L          |
| 8   | End to end, docs, verification   | item 1                | 4, 7       | M          |

Item 6 (the Use-by cut-off) does not gate batch 1: the cut-off is an injected policy (§7.2), so\neither answer is a one-constant change. Item 7 gates batch 1 because the rule schemas include the\nD16 activation fields.

### Batch 1 — Shared domain (`shared/src/donations/`)

- **New:** `constants.js` (approved categories per ADR-0015 D2 — the P1 list is **not** added,
  storage conditions, units, allergens, ingredient flags, statuses, error codes),
  `schemas.js` (Zod: donation create payload, packaged item, rule create/version/activate),
  `safety.js` (`checkDonationSafety`, `useByLimit`, PHASE-4 §4), `transitions.js`
  (`DONATION_TRANSITIONS`, `canTransition`, PHASE-4 §5), `declarations.js` (`DECLARATION_VERSIONS =
Object.freeze({})`, `currentDeclarationVersion()` → `null`), `index.js`.
- **Modified:** `shared/src/index.js` (export).
- **Dates:** Asia/Kolkata has no daylight saving, so the Use-by limit is
  `Date.UTC(y, m − 1, d) − 5 h 30 min`; no date library. Unit-test the boundaries 23:59:59 IST,
  00:00 IST and dates across UTC midnight.
- **Tests:** `shared/tests/unit/donations-*.test.js` — every item of PHASE-4 §11 "Shared unit".
- **Done when:** the validator refuses every pair without a rule (`SAFETY_RULE_MISSING`) and
  ignores Best Before in every case.

**Status (2026-12-21): implemented, uncommitted.** Files: `shared/src/donations/{constants,dates,
safety,schemas,transitions,declarations,index}.js`; `shared/src/index.js` (one export line).
Tests: `shared/tests/unit/donations-{safety,schemas,domain}.test.js` (156 new; shared 291, was
135). Differences from the list above, for later batches:

- New field and safety codes are `DONATION_VALIDATION_CODES`, not additions to the Phase 1–3
  `VALIDATION_CODES` (the client i18n test requires a translation for every one of those).
  Batch 4 must let `validate`'s `toValidationDetails` pass them through (today it maps unknown
  codes to `INVALID_TYPE`), and batch 7 adds their English copy under ADR-0015 D15.
- The validator ignores, and so fails closed on, any rule that is inactive, lacks a binding
  citation or has a malformed limit. `maxSafeUntil` is null unless every item has a limit.
- `isCurrentDeclarationVersion` accepts only the newest version in the map; `PINNED_DECLARATION_HASHES`
  in `donations-domain.test.js` is empty and must gain each approved text's SHA-256.
- No category, rule, declaration text or cut-off policy was chosen in code.

### Batch 2 — Rules (`server/src/modules/foodSafety/`)

- **New:** `foodSafetyRule.model.js` (PHASE-4 §3; unique `{ category, storage, version }` and partial unique `{ category, storage }` where
  `active: true`), `foodSafety.service.js` (create inactive, version inactive, activate,
  deactivate — each in one transaction with `recordAudit`), `foodSafety.routes.js` (donor
  `GET /food-safety-rules`, admin `/admin/food-safety-rules*`, PHASE-4 §6).
- **Modified:** `modules/audit/audit.constants.js` (entity `food_safety_rule`, actions
  `created`, `versioned`, `activated`, `deactivated`; no change to existing entries or checks),
  `server/src/app.js` (mount router).
- **Activation guard order:** rule exists → is inactive → has a binding citation → category is in
  the shared list → `approvalReference` present → deactivate previous active version and
  activate this one in the same transaction. A duplicate-key error from the partial index maps to
  409 `RULE_STATE_CONFLICT`.
- **Tests:** `server/tests/integration/foodSafetyRules.test.js` — 403 for every non-admin role,
  created inactive, activation refusals, concurrent activation leaves one active, before/after
  audit, the donor list shows active rules only.

**Status (2026-12-21): implemented and mounted by integration patch 1 (approved and applied); uncommitted.**

- `server/src/modules/foodSafety/`: `foodSafetyRule.model.js` (unique `{ category, storage,
version }`, partial unique `one_active_rule_per_pair`, `pre('validate')` refuses an active rule
  without a binding citation, `approvalReference`, `activatedBy` or `activatedAt`),
  `foodSafety.service.js` (create, version, activate, deactivate, list, active rules; every write
  in a transaction with its audit entry; duplicate keys → 409 `RULE_STATE_CONFLICT`),
  `foodSafety.routes.js` (`createFoodSafetyRuleRouters` → donor and admin routers),
  `validation.js` (parses with the shared schemas and passes Phase 4 codes through).
- Shared rule schemas are now **strict**: a client-sent `active`, `version`, `approvalReference`,
  activation field, or a `category`/`storage` in a version body is refused, not dropped.
- Tests: `server/tests/integration/foodSafetyRules.test.js` (50 on 2026-12-21), mounting the
  routers under the test-only `/fixture` prefix through the `mountApiV1` hook.
- **Applied 2026-12-21 (patch 1, approved):** the routers are mounted in `app.js`, and the
  `food_safety_rule` entity and its four actions are in `audit.constants.js`; the service uses
  `recordAudit` in production. `phase4-patch1.test.js` and `phase4-adversarial.test.js` cover the
  live mount.

### Batch 3 — Photo pipeline (`server/src/modules/donations/photos.js`)

- **Dependency:** `sharp` added to `server` (ADR-0015 D5). Record `npm audit` before and after.
- **New:** `photos.js` — multer memory storage (1–4 files, per-file byte limit, field and part
  limits like `documents.js`); signature check for JPEG and PNG only (ADR-0015 D5); HEIC/HEIF `ftyp` brands →
  `PHOTO_HEIC_NOT_SUPPORTED`; `sharp(buffer, { limitInputPixels, failOn: 'warning' })` →
  `.rotate()` → resize → re-encode without metadata; anything sharp cannot decode →
  `IMAGE_INVALID`. Details and limits: §7.4.
- **Modified:** `config/storage.js` — optional `namespace` (`documents` default |
  `donation-photos`), separate Cloudinary folder per namespace, memory and disk keyed the same
  way. Phase 3 callers pass nothing and are unchanged.
- **Tests:** `server/tests/unit/photos.test.js` (EXIF GPS and PNG text chunks absent after,
  orientation applied, pixel bomb refused, PDF renamed `.jpg` refused, HEIC refused) and
  `storage.test.js` additions (namespace isolation; default unchanged).

**Status (2026-12-21): pre-decode checks implemented, `sharp` not installed.** _(Superseded: `sharp` 0.35.6 installed 2026-12-22, §33.)_
`server/src/modules/donations/photoValidation.js`: type from magic bytes (JPEG, PNG; HEIF brands
→ `PHOTO_HEIC_NOT_SUPPORTED`; everything else refused before decoding), dimensions read from the
PNG IHDR or JPEG SOF header and refused above 40 MP or 20 000 px a side, 5 MiB and 1–4 count
checks. Re-encoding, metadata stripping, the `donation-photos` storage namespace and the multer
mapping still need batch 3 approval (`sharp`, `config/storage.js`).

### Batch 4 — Donations API (`server/src/modules/donations/`)

- **New:** `donation.model.js` (PHASE-4 §3; indexes `location 2dsphere`, `{ status, safeUntil }`,
  `{ donor, createdAt: -1 }`), `donation.service.js`, `donation.routes.js`, and
  `server/src/utils/transition.js` (the conditional-update helper of PHASE-4 §5, reused by
  Phases 5–6).
- **Modified:** `app.js` (mount; accept an injected `declarations` map **only outside
  production**, refusing it in production like the storage guard), `audit.constants.js`
  (entity `donation`, actions `created`, `cancelled`, `expired`).
- **Create flow:** authenticate → donor role → verified email → upload limiter → parse multipart
  → Zod (unknown keys stripped; `status`, `safetyCheck`, `donor` never read from the client) →
  declaration version equals the current approved version, else `DECLARATION_VERSION_INVALID`
  → verified food business when one is linked → service area → load active rules →
  `checkDonationSafety` with server time → process photos → `put` each → transaction: insert
  donation + `donation.created` audit → on any failure after a `put`, `remove` every stored key
  (best effort, logged without keys).
- **Reads:** list and detail filter by `donor: req.user.id` (404 for others; admin may read);
  photo download streams from storage with the ADR-0014 headers, never exposing keys.
- **Cancel:** `transition({ from: 'listed', to: 'cancelled' })`; losing a race returns 409.
- **Tests:** `server/tests/integration/donations.*.test.js` — PHASE-4 §11 "Server integration" plus the
  security matrix in §3 below.

**Status (2026-12-21): pure domain only.** `server/src/modules/donations/donation.domain.js`:
`donorEligibility` (donor role, verified email, active standing, verified organisation if one is
linked), `canReadDonation`/`canCancelDonation`, `isDueForExpiry` and `expiryFilter` (idempotent,
matches only `listed`), and `donationToJSON` (no storage keys, URLs or declaration IP). No model,
route or job. Tests: `server/tests/unit/donations.domain.test.js` (43, with the photo checks).

### Batch 5 — Sweeper (blocked by item 8, D17)

- **New:** `server/src/jobs/sweeper.js` (PHASE-4 §7). **Modified:** `server.js`, `utils/shutdown.js`
  (start and stop), `audit.service.js` `buildAuditEntry` (allow `ip: 'system'` with no actor for
  exactly `donation.expired` and `food_safety_rule.created`; the `admin.seeded` rule and every
  other check unchanged).
- **Tests:** injected clock; two sweepers expire one donation once with one audit entry;
  `ip: 'system'` still refused for every other action (extend `audit.service.test.js`).
- **If D17 is rejected:** this batch is not built (ADR-0015 D17); donations stay `listed` past
  `safeUntil`, so Phase 5 must not start until expiry is resolved.

### Batch 6 — Seed script (blocked by items 7 and 8)

- **New:** `server/src/scripts/seedReference.js`, `server/src/scripts/data/foodSafetyRules.js`
  (exported empty frozen array), `npm run seed:reference --workspace server`.
- Inserts approved rules **inactive** only; never activates or overwrites. With the empty file it
  inserts nothing. Tests follow `seedAdmin.test.js`.

### Batch 7 — Client

- **New:** `client/src/features/donations/` — `PostDonationPage.jsx`, `MyDonationsPage.jsx`,
  `DonationDetailPage.jsx`, `Countdown.jsx` (server-offset clock, coarse `aria-live`),
  `useVoiceInput.js` (Web Speech feature-detected; absent → control hidden), `PhotoPicker.jsx`;
  `client/src/features/admin/FoodSafetyRulesPage.jsx`.
- **Modified:** `app/routes.jsx`, `app/pages.jsx` (lazy routes, PHASE-4 §8),
  `components/layout/navigation.js`, `lib/queries.js`, `lib/errors.js` (new codes),
  `i18n/locales/en.js` (ADR-0015 D15 wording; Hindi and Punjabi stay drafts per ADR-0009),
  `test/mockApi.js`.
- **Without an approved declaration** the form shows that posting is not available yet and does
  not render a declaration text; with no active rule, every category/storage chip is disabled with
  the D15 wording.
- **Tests:** component tests per page, the forbidden-phrase test over `en.js`, axe on each page.

### Batch 8 — End to end, documentation, verification

- **Modified:** `client/e2e/stack.mjs` (pass a fixture declaration map in-process),
  **new** `client/e2e/donations.spec.js` (PHASE-4 §11).
- On acceptance only: ARCHITECTURE §6, §8, §11, §12 and ADR-0011 status (ADR-0015 "Amends").
- Run PHASE-4 §13 commands; check PHASE-4 §12 one by one.

## 3. Security test matrix

| Threat                                                 | Control                                                               | Test (batch)         |
| ------------------------------------------------------ | --------------------------------------------------------------------- | -------------------- |
| Another donor reads or cancels a listing               | Service filters by `donor`; 404, not 403                              | integration (4)      |
| Non-admin manages rules                                | `authorize('admin')` on every admin route                             | integration (2)      |
| Client sets `status`, `safetyCheck`, `donor`, `active` | Zod strips unknown keys; server sets these fields                     | integration (2, 4)   |
| Query injection via `status`, `page`                   | Enum and integer schemas; no raw query objects                        | integration (4)      |
| Rule activated without basis                           | Binding citation + approval reference + transaction + partial index   | integration (2)      |
| Posting without declaration or rule                    | Fail closed: `DECLARATION_VERSION_INVALID`, `SAFETY_RULE_MISSING`     | integration (4)      |
| Declaration injected in production                     | `createApp` refuses an injected map when `isProduction`               | unit (4)             |
| Spoofed or malicious image                             | Signature + sharp decode + pixel limit + re-encode                    | unit (3)             |
| Location leak in photo metadata                        | Re-encode without metadata                                            | unit (3)             |
| Storage key or path disclosure                         | Keys server-generated; never in responses, logs or audit              | integration (4)      |
| Upload flooding                                        | `limiters.uploads`; body and multipart limits                         | integration (4)      |
| Client clock manipulation                              | All checks use server time; countdown uses server offset              | unit (1), client (7) |
| Cancel/expire race                                     | Conditional update on `status: 'listed'`                              | integration (4, 5)   |
| Personal data in audit                                 | `audit.sanitize.js`; approval reference only free text                | integration (2, 4)   |
| Weakened Phase 1 audit rules                           | Existing audit tests unchanged; `ip: 'system'` limited to D17 actions | integration (5)      |
| Misleading safety copy                                 | Forbidden-phrase test over `en.js`                                    | client (7)           |

## 4. Failure handling, concurrency, rollback

- **Partial failure on create:** photos stored before the transaction are removed if anything
  later fails; a failed removal is logged (without keys) and leaves an orphan, never a listing.
- **Concurrency:** rule activation and cancel/expire use transactions or conditional updates; the
  partial unique index is the last line of defence. MongoDB must run as a replica set (Atlas does;
  tests use `MongoMemoryReplSet`).
- **Indexes:** both collections are new and empty, so index builds on deployment are instant.
- **Rollback:** every change is additive (new collections, routes, pages; optional storage
  namespace). Rolling back the code leaves Phase 0–3 behaviour as it is today; leftover
  `donations` and `foodsafetyrules` documents are inert. Deactivating all rules is the
  operational kill switch: posting fails closed immediately.
- **D17 rollback:** reverting the audit change restores the Phase 1 rule exactly; already written
  `ip: 'system'` entries remain valid append-only history.

## 5. Environment and deployment prerequisites

- No new environment variables (PHASE-4 §9). `sharp` ships prebuilt binaries for Node 22 on
  Windows and Linux x64; CI must install it on `ubuntu-latest`.
- Production storage needs the existing three `CLOUDINARY_*` variables; photos use their own
  folder. Live Cloudinary testing and ClamAV remain Phase 11 blockers (ADR-0014).
- Deployed posting additionally needs ADR-0015 §8 items 4 and 5 approved and a rule activated
  with its approval reference; the pilot needs every ADR-0015 §7 blocker.

## 6. Recommended first batch

Batch 1 (shared domain), immediately after owner approval of items 1 and 7 (item 6 not needed, §7.2). It is pure code with
no dependency, database or Phase 0–3 change, it fixes every validation code and the Use-by
boundary used by all later batches, and its tests run in seconds. Batch 3 can follow in parallel
because it does not depend on batch 1.

## 7. Design questions investigated (no decision taken)

### 7.1 Expiry audit without weakening Phase 1 (ADR-0015 D17)

Verified in `server/src/modules/audit/audit.service.js`: `buildAuditEntry` accepts `ip: 'system'`
only when `action === 'admin.seeded'`, and every other entry needs a valid IPv4/IPv6 address.
`AuditLog` is append-only and written only through `recordAudit`.

| Option                                                                                               | Phase 1 change                                     | Risk                                                                                                                               | Phase 5 effect                                                                |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A. D17 as proposed: exact allowlist (`admin.seeded`, `donation.expired`, `food_safety_rule.created`) | One condition widened; every other check unchanged | Low. Each new system action is a reviewed code change; a test asserts `'system'` is refused for all other actions                  | Phase 5 timeouts extend the same allowlist with their own review              |
| B. Separate job-event collection                                                                     | None                                               | Splits the audit trail; contradicts ARCHITECTURE §9 ("AuditLog … all status transitions"); a second append-only store to secure    | Phase 5 inherits two trails                                                   |
| C. No sweeper: expiry derived at read time (`safeUntil ≤ now` treated as expired)                    | None                                               | `status` stays `listed` in storage; every reader must apply the rule; contradicts D7 (`listed → expired` is an audited transition) | Phase 5 offer timeouts still write without a request, so the question returns |
| D. Attribute system writes to a seeded "system" user and a loopback IP                               | None in code                                       | **Rejected by this plan:** records a request that never happened, which falsifies the audit trail                                  | —                                                                             |

Finding: Phase 5 offer timeouts and tier escalation also change state without a request
(ARCHITECTURE §4), so some form of request-less audit is needed by Phase 5 whichever way D17 is
decided. Option A is the smallest change that keeps one trail; B and C defer the problem. This is
analysis for the owner, not a decision; D17 stays pending.

### 7.2 Use-by cut-off as an injected policy (ADR-0015 Q12)

**Implemented in batch 1.** `shared/src/donations/dates.js` exports `useByLimit(useBy, policy)`
with `policy ∈ USE_BY_CUTOFF_POLICIES` (`start_of_day`, `end_of_day`), and `checkDonationSafety`
requires `useByCutoff`; a missing or unknown policy throws, so no caller can fall back to a
default. Shared code deliberately chooses **no** policy. Q12 was approved as `start_of_day` on
2026-12-22; the server passes one value from the single frozen constant `USE_BY_CUTOFF`
(`donation.domain.js`), not an environment variable or a
SystemConfig key, so no deployment setting can relax it. Tests run both policies, so either
answer to §8 item 6 changes only that constant.

### 7.3 Every path that could make a rule active

| Path                                         | Can it activate?                                          | Control (batch)                                                                                                       |
| -------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `POST /admin/food-safety-rules`, `/versions` | No: always inactive; `active` from the client is stripped | Zod schema without `active`; integration test (2)                                                                     |
| `POST /admin/food-safety-rules/:id/activate` | Yes, the only one                                         | Admin role, binding citation, approval reference, transaction, partial unique index (2)                               |
| Seed script                                  | No: inserts inactive only; never updates                  | Unit test with a fixture entry asserts `active: false` (6)                                                            |
| Test fixtures                                | Only in the in-memory test database                       | Fixtures live under `server/tests` and `client/e2e`; never imported by `server/src`                                   |
| `createApp({ mountApiV1 })` test routes      | Only if a caller injects them; `server.js` does not       | Existing; no production guard today. **Recommendation** (Phase 0–3 change, needs approval): refuse it in production   |
| Environment / SystemConfig                   | No such setting exists or is added                        | Review rule: no rule or declaration data from configuration                                                           |
| Direct database write                        | Outside the software                                      | Defence in depth (2): schema validator requires `approvalReference`, `activatedBy`, `activatedAt` when `active: true` |

### 7.4 Photo pipeline facts and limits

Verified against `modules/verification/documents.js` (multer 2.5.0 installed; `sharp` not
installed):

- The existing middleware maps only `LIMIT_FILE_SIZE` to a specific code and every other multer
  error to `VALIDATION_ERROR`. Photos need their own mapping: `LIMIT_FILE_COUNT` →
  `PHOTO_LIMIT`, `LIMIT_FILE_SIZE` → `FILE_TOO_LARGE`, and no file → `PHOTOS_REQUIRED`.
- Memory storage holds up to 4 × 5 MiB per request; the upload limiter bounds concurrency. Also
  set `sharp.concurrency(1)` and `sharp.cache(false)`, and process a donation's photos one at a time
  (§34: `concurrency` limits threads per image, not images in parallel).
- The client's `Content-Type` and file name are ignored; type comes from magic bytes only. The
  signature check runs **before** sharp, so formats libvips can decode but D5 forbids (SVG, GIF,
  TIFF, WebP, AVIF) never reach the decoder.
- `sharp(buffer, { limitInputPixels: 40_000_000, failOn: 'warning', pages: 1 })` refuses pixel
  bombs and decodes only the first frame. `.rotate()` applies EXIF orientation, then
  `.resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })`,
  `.toColourspace('srgb')`, and re-encoding without `.withMetadata()` (output JPEG; PNG alpha
  flattened on white). The output format is a plan choice, not an ADR decision.
- Download: `Content-Type` from the stored value, `Cache-Control: no-store`,
  `X-Content-Type-Options: nosniff`, `Content-Disposition: inline` (the same headers as
  `documents.js`; `helmet()` is already applied app-wide).
- Orphans: `put` happens before the transaction. On failure every stored key is removed (as in
  `verification.service.js`); a failed `remove` is logged without the key. An orphan is never
  linked to a listing or served; there is no scheduled orphan sweep in Phase 4 (risk, §10).

## 8. Test matrices

### 8.1 RBAC and ownership

| Endpoint (PHASE-4 §6)                    | anonymous | donor (owner) | other donor | NGO / volunteer / partner | admin |
| ---------------------------------------- | --------- | ------------- | ----------- | ------------------------- | ----- |
| `GET /food-safety-rules`                 | 401       | 200           | 200         | 403                       | 403   |
| `POST /donations`                        | 401       | 201\*         | —           | 403                       | 403   |
| `GET /donations/mine`                    | 401       | 200 (own)     | 200 (own)   | 403                       | 403   |
| `GET /donations/:id`, `/photos/:photoId` | 401       | 200           | 404         | 403                       | 200   |
| `POST /donations/:id/cancel`             | 401       | 200           | 404         | 403                       | 403   |
| `/admin/food-safety-rules*`              | 401       | 403           | 403         | 403                       | 200   |

\* Also requires a verified email and, with a linked food business, a verified organisation. A
suspended account gets 403 `ACCOUNT_SUSPENDED` from the existing `authenticate` middleware.

### 8.2 Food-safety decisions (unit, batch 1; integration, batch 4)

| Case                                                    | Expected                                            |
| ------------------------------------------------------- | --------------------------------------------------- |
| No active rule for a pair (default state)               | `SAFETY_RULE_MISSING`                               |
| `cooked_meal`, `raw_produce`, any `hot_held`            | `SAFETY_RULE_MISSING` (no candidate exists)         |
| P1 category sent (`cooked_gravy_dish`)                  | `VALIDATION_ERROR` (not in the enum)                |
| Packaged item without Use-by (Best-Before-only, exempt) | `USE_BY_DATE_REQUIRED`                              |
| Use-by date already begun (IST)                         | `USE_BY_DATE_PASSED`                                |
| Use-by tomorrow; `safeUntil` 23:59 IST today            | allowed (start-of-day policy)                       |
| Use-by tomorrow; `safeUntil` 00:00:01 IST tomorrow      | `SAFE_UNTIL_EXCEEDS_RULE`                           |
| Best Before earlier than Use-by                         | ignored; decided on Use-by only                     |
| `labelStorage` ≠ `storage`                              | `PACKAGE_STORAGE_MISMATCH`                          |
| `unopened` or `storedAsLabelled` missing                | `PACKAGE_CONFIRMATION_REQUIRED`                     |
| `safeUntil` ≤ now; pickup window ends after `safeUntil` | `SAFE_UNTIL_PAST`; `PICKUP_WINDOW_AFTER_SAFE_UNTIL` |
| `preparedAt` > now + 5 min                              | `PREPARED_AT_FUTURE`                                |
| Several items: limit = earliest item                    | earliest wins                                       |
| Rule deactivated after posting                          | listing unchanged (D13); next posting refused       |
| No approved declaration version (default state)         | `DECLARATION_VERSION_INVALID`                       |

### 8.3 Upload security (batch 3 unit; batch 4 integration)

| Input                                      | Expected                                                  |
| ------------------------------------------ | --------------------------------------------------------- |
| 0 / 5 photos                               | `PHOTOS_REQUIRED` / `PHOTO_LIMIT`                         |
| 5 MiB + 1 byte                             | `FILE_TOO_LARGE`                                          |
| PDF, SVG, GIF, WebP, HTML renamed `.jpg`   | `FILE_TYPE_NOT_ALLOWED`                                   |
| HEIC / HEIF                                | `PHOTO_HEIC_NOT_SUPPORTED`                                |
| Truncated JPEG, JPEG header with junk body | `IMAGE_INVALID`                                           |
| 10 000 × 10 000 PNG (small file, 100 MP)   | `IMAGE_INVALID` (pixel limit)                             |
| JPEG with GPS EXIF; PNG with `tEXt` chunk  | stored bytes have no EXIF, GPS or text chunks             |
| EXIF orientation 6                         | stored image rotated, orientation tag absent              |
| Extra multipart field or file field name   | `VALIDATION_ERROR`                                        |
| Storage `put` fails on photo 3             | 503 `STORAGE_UNAVAILABLE`; photos 1–2 removed; no listing |
| Transaction fails after all `put`s         | every key removed; no listing; no audit entry             |
| Photo id of another donor's listing        | 404                                                       |
| Response bodies and logs                   | never contain a storage key or URL                        |

### 8.4 Concurrency and abuse

| Scenario                                                                | Expected                                                                 |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Two admins create a new version of one pair at once                     | one succeeds; the other 409 `RULE_STATE_CONFLICT` (unique version index) |
| Two admins activate two versions of one pair                            | exactly one active; the other 409 `RULE_STATE_CONFLICT`                  |
| Cancel and expiry at the same moment                                    | one wins; the other is 409 or a no-op; one audit entry                   |
| Two sweepers (D17 only)                                                 | each donation expired once, one audit entry                              |
| Double-submitted `POST /donations`                                      | two listings (accepted risk, PHASE-4 §14); either can be cancelled       |
| Client sends `status`, `donor`, `safetyCheck`, `declaration.acceptedAt` | ignored; server values stored                                            |
| `status[$ne]=x`, `page=-1`, `page=1e9`                                  | 400 `STATUS_INVALID` / `PAGE_INVALID`                                    |
| Location outside India or outside the pilot radius                      | `VALIDATION_ERROR` / `OUTSIDE_SERVICE_AREA`                              |
| Upload flood                                                            | 429 from `limiters.uploads`                                              |

End-to-end coverage stays as listed in PHASE-4 §11.

## 9. Acceptance criteria per batch

| Batch | Done when                                                                                                                                                                                 |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | §8.2 passes with both cut-off policies; the categories equal ADR-0015 D2's approved list; `DECLARATION_VERSIONS` is empty; shared coverage at least the Phase 3 baseline                  |
| 2     | §7.3 controls tested; §8.1 rule rows pass; concurrent activation leaves one active rule; every change has before/after audit; no rule exists after the test run outside the test database |
| 3     | §8.3 unit rows pass; Phase 3 storage tests unchanged and passing; `npm audit` shows no new high or critical advisory                                                                      |
| 4     | §8.1 donation rows, §8.2 integration rows, §8.3 integration rows and §8.4 pass; posting without fixtures fails closed                                                                     |
| 5     | D17 approved first; two-sweeper test passes; `'system'` refused for every non-allowlisted action; existing audit tests unchanged                                                          |
| 6     | Items 7 and 8 approved first; empty data file inserts nothing; a fixture entry is inserted inactive and is idempotent                                                                     |
| 7     | Every page has loading, empty and error states; axe passes; forbidden-phrase test passes; no declaration text rendered while none is approved                                             |
| 8     | PHASE-4 §12 criteria checked one by one; §13 commands pass; Phase 0–3 test counts not lower than the baseline                                                                             |

## 10. Phase 5 dependencies

Phase 5 preparation (decisions, contracts, order, tests): [PHASE-5-PLAN.md](PHASE-5-PLAN.md).

| Phase 5 needs (ARCHITECTURE §4, §13)                         | Provided by             | If a pending decision is rejected                                                 |
| ------------------------------------------------------------ | ----------------------- | --------------------------------------------------------------------------------- |
| `Donation` with `location 2dsphere`, `{ status, safeUntil }` | batch 4                 | —                                                                                 |
| `safeUntil` and `T_safe` for scoring and feasibility         | batch 4                 | —                                                                                 |
| `listed → expired` so expired food is never offered          | batch 5                 | D17 rejected: no sweeper; Phase 5 must solve expiry first (§7.1)                  |
| Request-less audit for offer timeouts and escalation         | D17 pattern             | D17 rejected: Phase 5 needs its own decision                                      |
| Re-check against active rules before every offer (D13)       | batch 1 validator       | —                                                                                 |
| `transition()` helper and `DONATION_TRANSITIONS`             | batches 1, 4            | —                                                                                 |
| `currentTier`, `matchedOrg` fields (unset in Phase 4)        | batch 4                 | —                                                                                 |
| Any real listing to allocate in a deployed environment       | items 4, 5 + activation | Items 4 or 5 rejected or held: Phase 5 can be built and tested only with fixtures |
| Pilot                                                        | ADR-0015 §7             | Any blocker unresolved: no pilot                                                  |

## 11. Remaining risks

- **Orphaned photos** after a failed cleanup are logged but not swept; acceptable for Phase 4,
  revisit with ClamAV in Phase 11.
- **Test-route injection** (`mountApiV1`) has no production guard; recommendation in §7.3 needs
  approval because it changes Phase 0 code.
- **`sharp` native binary** adds platform-specific install risk; verified only when installed.
- **Approval references** are traceable but cannot be proven genuine by software.
- **Duplicate listings** on network retry (PHASE-4 §14).
- All legal questions and pending decisions: ADR-0015 §6 and §8.

## 12. Implementation status (2026-12-21; updated 2026-12-26)

| Batch | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Evidence                                                                                                                            |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Implemented, tested                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `shared/tests/unit/donations-*.test.js`                                                                                             |
| 2     | Implemented, tested and **mounted** by integration patch 1 (approved and applied 2026-12-21): `GET /food-safety-rules` (donor), `/admin/food-safety-rules` (admin), real `recordAudit`. No rule is seeded or active                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `foodSafetyRules.test.js`, `phase4-patch1.test.js`                                                                                  |
| 3     | Implemented, tested and **wired** (patches 5 and 7, applied 2026-12-22): pre-decode checks; `sharpPhotoProcessor.js` with real `sharp` 0.35.6 (§33) and the private `donation-photos` store, passed in by `createDonationDependencies(config)`. Never run against a real Cloudinary account or real phone photos                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `donations.domain.test.js`, `photoProcessor.test.js`, `photoProcessor.sharp.test.js`, `phase4-wiring.test.js`                       |
| 4     | Implemented and tested; patches 2 and 7 **applied 2026-12-22**: **mounted** in the real server (`server.js` passes `createDonationDependencies(config)`), new posts refused: the declaration `2026-12-v1` is set (Q13, §48) but no rule is active, so `SAFETY_RULE_MISSING` on `items` before admission; a retry of an existing listing replays or gets 409: `donation.model.js` (indexes `location 2dsphere`, `{ status, safeUntil }`, `{ donor, createdAt: -1 }`, partial unique `one_donation_per_idempotency_key`), `donation.service.js` (eligibility, fail-closed safety check, photo store/cleanup, transaction + audit, optional `Idempotency-Key`, atomic cancel, owner/admin reads, pagination), `donation.routes.js` (own multer mapping); photo processing and audit are injected | `server/tests/integration/donations.test.js` (81 on 2026-12-21)                                                                     |
| 5     | Partially implemented: `expireOne.js` (conditional transition and `donation.expired` audit in one transaction, accepted by the audit service since D17 step 1, §47.1) and `expiryRunner.js`, tested with the real audit including the expiry/cancel race (§47.2). The sweeper is **not built**; nothing is wired or scheduled, and enabling it needs owner approval (§47.3)                                                                                                                                                                                                                                                                                                                                                                                                                   | `expiryRunner.test.js`; `donations.test.js` ("expiry write side", real-audit race, §47.2)                                           |
| 6     | Not started: `scripts/seedReference.js` does not exist. Its gates (items 7 and 8) are approved, but no rule is approved, so it would have nothing to insert                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | —                                                                                                                                   |
| 7     | Implemented, tested and **mounted**: admin rule page (patch 4, 2026-12-21); Post food at `/donations/new` (2026-12-22, §40.2), permanently closed (no `onSubmit`, Post disabled); My listings at `/donations/mine` (patch 6); navigation; donation API client with `Idempotency-Key` (patch 3). Components: `DonationList`, `DonationForm`, `donationForm.js`, `DonationSummary`, `Countdown`, `PhotoPicker`, `RuleForm`, `RuleHistory`, `rulesApi.js`. Voice input (D8, 2026-12-26): `useVoiceInput.js` and `VoiceInputButton.jsx` on item name, Landmark and Notes, shown only where the Web Speech API exists (§49.1)                                                                                                                                                                      | `client/src/features/donations/*.test.jsx` (including `postFood.routing`, `myDonations.routing`, `rulesPage.routing`, `voiceInput`) |
| 8     | Implemented and tested (2026-12-26): Phase 4 Playwright test `client/e2e/phase4.spec.js` (4 tests, closed state, §49.2) and Phase 4 copy moved into `i18n/locales/en.js` under `donations` (English only; Hindi and Punjabi fall back to English until reviewed, ADR-0009; §49.3); release-readiness report                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | CI run `51898946503` on `13f9d19` (2026-12-26); local full gate on Node 22.24.0 and 26.15.1 (§49.4)                                 |

Phase 4 copy lives in `i18n/locales/en.js` under `donations` (moved 2026-12-26, §49.3);
`client/src/features/donations/copy.js` keeps its exports as live views of the catalogue. No Hindi or
Punjabi Phase 4 text exists: those locales fall back to English until a fluent reviewer drafts
and approves them (ADR-0009).

### 12.1 Integration checklist (each needs the approval named)

1. **Done** (patch 1, approved and applied 2026-12-21): `audit.constants.js` has entity
   `food_safety_rule` and actions `food_safety_rule.created`, `.versioned`, `.activated`,
   `.deactivated`; the rule service now reads them from there.
2. **Done** (patch 1): `app.js` mounts the rule routers with
   `createFoodSafetyRuleService({ audit: recordAudit })`. Rule administration is live; activating
   any rule is still an owner decision (ADR-0015 §8).
3. Batch 3: `sharp` — **done** (exact `0.35.6`, §33); `namespace` in `config/storage.js` (patch 5) — **applied 2026-12-22**.
4. **Done** (patch 2, applied 2026-12-22). Batch 4: mount `createDonationRouter` at `/donations` with `createDonationService({ audit: recordAudit, photoStore, processPhoto, ... })` — needs steps 1–3 approved and new audit actions `donation.created`, `donation.cancelled`; production posting still needs item 4 (an active rule; item 5 is set, 2026-12-25); item 6 is approved and the server constant `USE_BY_CUTOFF` exists (§37).
5. **Done** for the write side (D17 approved 2026-12-24; §47.1–§47.2). Batch 5: implement `expireOne` (conditional update + audit in one transaction). The sweeper (§47.3) is not built.
6. **Partly done**: pages, routes, navigation and API calls (patches 3, 4 and 6 and the Post food route, 2026-12-22). Batch 7: pages, routes, navigation, API calls, i18n — after steps 1–2 and 4. Done 2026-12-26: i18n (English) and voice input (§49). Connecting Post food's submit is an owner decision.

## 13. Security review of implemented code

| Threat                             | Scenario                                              | Control in code                                                                                                                                                                 | Test                                            | Gap / remediation                                                                                                          | Severity if gap   |
| ---------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Broken access control, escalation  | Donor or NGO calls admin rule routes                  | `authorize(ADMIN)` on the admin router, role from the database                                                                                                                  | foodSafetyRules RBAC tests                      | None                                                                                                                       | —                 |
| Mass assignment                    | Body sets `active`, `version`, `approvalReference`    | Strict Zod schemas refuse unknown keys                                                                                                                                          | schema and integration tests                    | None                                                                                                                       | —                 |
| NoSQL injection                    | `{"$ne": null}` in a field or query                   | Zod types; `active` query must be `true`/`false`; ids checked with `isValidObjectId`                                                                                            | integration tests                               | None                                                                                                                       | —                 |
| Prototype pollution                | `__proto__` key in a body                             | Strict schemas refuse the key                                                                                                                                                   | shared schema test                              | None                                                                                                                       | —                 |
| IDOR                               | Donor reads another donor's donation                  | `canReadDonation` (owner or admin)                                                                                                                                              | domain unit tests                               | Enforced only once batch 4 routes use it                                                                                   | High until used   |
| Rule manipulation                  | Activation without evidence; direct DB write          | Service requires binding citation and reference; model `pre('validate')`; partial unique index                                                                                  | integration tests                               | Raw driver writes bypass Mongoose validation; a MongoDB `$jsonSchema` validator would close it (migration, needs approval) | Medium            |
| Race conditions                    | Concurrent activation / versions                      | Transactions, unique and partial unique indexes → 409                                                                                                                           | concurrency tests                               | None                                                                                                                       | —                 |
| Audit tampering / transaction fail | Audit write fails after a change                      | Change and audit in one transaction; injected audit failure rolls back                                                                                                          | integration test                                | Real `recordAudit` not wired (step 1)                                                                                      | —                 |
| Sensitive data in audit            | Rationale or personal data logged                     | Audit holds ids, versions and the reference only                                                                                                                                | integration test                                | The reference is admin free text; policy: no personal data                                                                 | Low               |
| Malformed uploads, image bombs     | Spoofed type, 100 MP PNG, HEIC                        | Magic bytes, header dimensions ≤ 40 MP / 20 000 px before decoding                                                                                                              | photo unit tests                                | Header checks are **not** sanitisation: metadata stays until `sharp` re-encodes (step 3)                                   | High until step 3 |
| XSS                                | Item names or notes rendered                          | React escapes text; no `dangerouslySetInnerHTML` in new components                                                                                                              | —                                               | None                                                                                                                       | —                 |
| SSRF                               | Citation URL fetched                                  | URLs are stored only, never fetched; https-only                                                                                                                                 | schema tests                                    | None                                                                                                                       | —                 |
| CSRF                               | Cross-site rule activation                            | Bearer access token in memory (Phase 1); no cookie auth on these routes                                                                                                         | Phase 1 tests                                   | None                                                                                                                       | —                 |
| Rate-limit bypass                  | Flood admin rule routes                               | Global `RATE_LIMIT_API_PER_IP` (rule routes mounted by patch 1); admin role required                                                                                            | Phase 1 tests; `phase4-patch1.test.js`          | Uploads use `limiters.uploads` once patch 2 is applied                                                                     | Low               |
| Replay / duplicate submission      | Retried `POST /donations`; key reused with other data | Per-donor `Idempotency-Key`, partial unique index, request fingerprint (SHA-256 of data and photo bytes); a different request with a used key gets 409 `IDEMPOTENCY_KEY_REUSED` | `donations.test.js` (sequential and concurrent) | Without a key, a retry creates a second listing (client support needs a `lib/api.js` header option)                        | Low               |
| Incorrect expiry                   | Wrong IST boundary                                    | `useByLimit` with required policy; tests at 00:00 IST                                                                                                                           | shared safety tests                             | Policy value pending (item 6)                                                                                              | —                 |
| Insecure logging                   | Error message with personal data                      | Expiry runner logs id and error name only                                                                                                                                       | expiry runner test                              | None                                                                                                                       | —                 |
| Storage authorisation, retention   | Photo URL leaked                                      | `donationToJSON` strips keys and URLs; storage private (ADR-0014)                                                                                                               | domain unit tests                               | Photo download route is batch 4                                                                                            | —                 |

## 14. Privacy, retention and operations

- **Data classification:** rule data is public-sector reference data (no personal data except
  `createdBy`/`activatedBy` user ids). Donations hold personal data: donor id, location,
  address, photos and notes. Photos may show people or places.
- **Minimisation:** the donor rule endpoint returns category, storage, basis, hours and
  citation titles only; `donationToJSON` never returns storage keys, URLs or declaration IPs.
- **Retention:** **decision required** for donations, photos and rule history; this document
  sets no durations. Audit retention follows Phase 1 (append-only).
- **Export and deletion:** account deletion's effect on donations and photos is **decision
  required** before the pilot.
- **Environment:** no new variables. Existing `MONGODB_URI`, `CLOUDINARY_*`,
  `RATE_LIMIT_UPLOADS_PER_USER` are reused.
- **MongoDB:** transactions need a replica set (Atlas provides one; tests use
  `MongoMemoryReplSet`). A standalone server makes every rule write fail with 500, never a
  partial write.
- **Indexes:** built by Mongoose automatic indexing on model load (no `autoIndex` override in
  `config/db.js`). Verify in production with `db.foodsafetyrules.getIndexes()`: expect
  `category_1_storage_1_version_1` (unique) and `one_active_rule_per_pair` (partial unique).
  If an index build fails because of duplicates, rule writes still run in transactions, but the
  uniqueness guarantee is missing — treat as an incident.
- **Rollback:** all Phase 4 code is additive. Before mounting, removing it has no effect. After
  mounting, deactivating every rule stops all posting immediately; the collection can stay.
- **Monitoring:** log events `donation_expiry_run`, `donation_expiry_failed`,
  `donation_expiry_run_failed`; alert when `failed > 0` on consecutive runs (batch 5).
- **Incidents:** a wrongly activated rule is deactivated by an admin (audited), then reviewed
  against its approval reference.
- **Orphaned photos:** none can exist yet (no upload path). From batch 3, failed cleanup is
  logged without the key; an orphan sweep is a later decision.
- **Pending:** ADR-0015 §8 items 2–6, 8, 9; the approvals in §12.1.

### 12.2 Review findings fixed (2026-12-21)

- `expiryFilter`'s `$lte` was rejected by the Phase 0 `sanitizeFilter` (CastError); the service
  now wraps it in `mongoose.trusted`, as the Phase 1 session code does. Regression test added.
- `GET /donations/mine` refused query objects (`status[$ne]`) only by type; unknown query keys
  are now refused (`VALIDATION_ERROR`).
- Client-sent `status`, `donor`, `safetyCheck`, `declaration.acceptedAt` are ignored; server
  values are stored (tests).
- Idempotency keys are scoped per donor; concurrent retries create one listing (tests).
- Every photo is type- and dimension-checked before processing; refused uploads store nothing.
- A reused `Idempotency-Key` with a different body or photos was silently replayed (the donor
  saw the first listing as if the second had been saved). It is now refused with 409
  `IDEMPOTENCY_KEY_REUSED`; the stored fingerprint is never returned (tests, including a race).
- The cancel body is parsed with the shared `cancelDonationSchema` (strict; reason trimmed, at
  most 500 characters; operator objects refused) instead of a hand-written key check.
- Every donation route refuses missing and malformed tokens (401), and NGO, volunteer and admin
  roles cannot post, cancel or list "mine" (403) — tests.
- Earlier results (2026-12-21, before patch 1): shared 298, server 842 (health suite needed a solo rerun under memory pressure), client 306; Playwright 7/7 on the second attempt; format, lint and build pass. The combined `npm run check` timed out under low free memory (about 2 GB); each suite passed when run separately.

## 15. Integration patches

Two ordered patches in [`patches/`](patches/). Each was verified on 2026-12-21 in a separate
git worktree at HEAD plus the uncommitted Phase 4 files: applied in order with `git apply`;
Prettier and ESLint clean after each; full server suite **857 passed** with both applied. They
were generated against that tree. **Patch 1 was approved and applied on 2026-12-21.**
Patch 2 was not applied at that time; it was approved and **applied on 2026-12-22** (§40).

| Patch                            | Files (all additive)                                                                                                       | What it does                                                                                                                                                                                                        | Approval needed                                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `phase4-1-rule-routes.patch`     | `app.js`; `audit.constants.js`; `foodSafetyRules.test.js` (drops the two "not mounted" tests); new `phase4-patch1.test.js` | Entity `food_safety_rule`; actions `food_safety_rule.created/versioned/activated/deactivated`; mounts `GET /food-safety-rules` (donor) and `/admin/food-safety-rules` (before `/admin`) with the real `recordAudit` | Owner: Phase 0 (`app.js`) and Phase 1 (`audit.constants.js`) change |
| `phase4-2-donation-routes.patch` | Revised 2026-12-21: see §20 (now also `donation.service.js`; takes only three dependencies)                                | Entity `donation`; actions `donation.created`, `donation.cancelled` (no `donation.expired`: D17); `/donations` mounted only with `createApp({ donations })`                                                         | §20.1 E                                                             |

Middleware order. Rule routes (patch 1, live): global API limiter → JSON parser →
`authenticate` → `authorize(DONOR)` for `GET /food-safety-rules`, `authorize(ADMIN)` for
`/admin/food-safety-rules` → handler; no verified-email check and no extra limiter, matching the
Phase 3 admin router. Donation routes (patch 2, applied; mounted only when `server.js` passes
`donations`, which it does since patch 7, §41; every post is still refused): global API limiter →
JSON parser →
`authenticate` → `authorize(role)` → `requireVerifiedEmail` (writes) → `limiters.uploads`
(`POST /donations`) → handler.
No `'system'` IP is added: `recordAudit` still refuses it for every new action (tested).
Note: photo uploads share the Phase 3 per-user `uploads` budget (`RATE_LIMIT_UPLOADS_PER_USER`);
a separate budget would be a new configuration decision.

Before patch 1, the Phase 4 rule tests mount their routers under the test-only `/fixture`
prefix so a real mount can never shadow them.

### 15.1 Photo pipeline proposal (batch 3, not done)

1. Dependency: `sharp` (native libvips binary). Install only with approval; re-run `npm audit`
   (today: 0 vulnerabilities with and without dev dependencies) and CI on `ubuntu-latest`.
2. New `server/src/modules/donations/photoProcessor.js` implementing the injected
   `processPhoto({ buffer, mimeType, width, height })` contract already used by
   `donation.service.js`: `sharp(buffer, { limitInputPixels: 40_000_000, failOn: 'warning', pages: 1 })
.rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
.toColourspace('srgb').jpeg({ quality: 82 })` with `sharp.cache(false)` and
   `sharp.concurrency(1)`; no `withMetadata()`. Tests must prove EXIF/GPS and PNG text chunks
   are gone from the output.
3. `config/storage.js`: optional `namespace` (`documents` default, `donation-photos`), so Phase 3
   keeps its folder; `server.js` passes `{ photoStore, processPhoto, useByCutoff }` to `createApp`.
4. Orphans: the service removes stored photos on any failure; a failed removal is logged as
   `donation_photo_cleanup_failed` without the key. A scheduled orphan sweep is a later decision.

## 16. Acceptance status (PHASE-4 §12, verified 2026-12-21; updated 2026-12-26)

| #   | Criterion (short)                                                          | Status      | Evidence / gap                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Docs approved; nothing unapproved seeded/active                            | Met         | Items 1 and 7 approved 2026-12-21; no seed, no active rule; declaration `2026-12-v1` set 2026-12-25 (Q13, §48)                                                                                                                                                                                                                                                                                                                                              |
| 2   | Posting with fixtures; refusals by role/state                              | Met (tests) | `donations.test.js`; through `app.js` and `server.js` in `phase4-patch2.test.js` and `phase4-wiring.test.js`                                                                                                                                                                                                                                                                                                                                                |
| 3   | Server refusals (rules, dates, packaged, photos)                           | Met (tests) | All refusals tested; undecodable image refused by real `sharp`; routes mounted (patch 2)                                                                                                                                                                                                                                                                                                                                                                    |
| 4   | No metadata; keys private; owner/admin only                                | Met (tests) | Metadata removed by real `sharp` (`photoProcessor.sharp.test.js`), wired by patch 7; keys and access tested                                                                                                                                                                                                                                                                                                                                                 |
| 5   | Expiry within ~30 s, once, audited                                         | Partial     | Audited write side accepted (D17 step 1, §47.1) and exactly once under the expiry/cancel race (§47.2). The ~30 s requirement is not met: the sweeper is not built (§47.3)                                                                                                                                                                                                                                                                                   |
| 6   | Cancel only from `listed`; one concurrent winner                           | Met         | Integration tests                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 7   | Rules inactive, binding citation, reference, versions, one active, audited | Met         | `foodSafetyRules.test.js`; live mount and real audit in `phase4-patch1.test.js`                                                                                                                                                                                                                                                                                                                                                                             |
| 8   | UI copy, countdown, Best before, mic, axe                                  | Met (tests) | Pages mounted; copy (in the i18n catalogue), countdown, Best before and axe tested; voice input (D8) built and tested with a mocked Web Speech API (§49.1); never tried on a real device                                                                                                                                                                                                                                                                    |
| 9   | No fake data, dead buttons, later phases                                   | Met         | Pages mounted with API data only. Post food's Post button is disabled on purpose while posting is closed (closed route, §40.2); no donation submit path is connected. Owner approved on 2026-12-26 that this intentional disabled state is not a dead button. A forced submit sends nothing (`postFood.routing.test.jsx`; `phase4.spec.js`: no `POST`)                                                                                                      |
| 10  | Earlier tests unchanged; `npm audit` 0 incl. `sharp`                       | Met         | Earlier-phase tests changed only by approved patch content: patch 2 (`audit.service.test.js`, `http-baseline.test.js`), patch 3 (`client/src/lib/api.test.js`), patch 5 (`server/tests/unit/storage.test.js`) (§20, §31.4, §39) and D17 step 1 (`audit.service.test.js`, §47.1); all other earlier tests unchanged and passing (the E2E stack, `client/e2e/stack.mjs`, now also mounts the donation routes, §49.2); `npm audit` 0 and 0 (re-run 2026-12-26) |

Score: met = 1, partial = 0.5, not met = 0 → (9 × 1 + 1 × 0.5 + 0 × 0) / 10 = **95%** (90% before
the criterion 9 owner review of 2026-12-26; 85% before the batch 8 work of 2026-12-26; 65% on
2026-12-21). Criterion 5 stays Partial: the expiry sweeper is not built.

Criterion 7 was already met through the isolated router and is now also met on the live mount.
Earlier-phase tests were changed only by approved patch content, recorded under criterion 10:
patch 2 changed `audit.service.test.js` (its example of an unknown entity) and
`http-baseline.test.js` (CORS `Idempotency-Key`), patch 3 extended `client/src/lib/api.test.js`
and patch 5 extended `server/tests/unit/storage.test.js` (§20, §31.4, §39); D17 step 1 changed
the audit allowlist tests in `audit.service.test.js` (§47.1). Every other earlier test is
unchanged. Criterion 8 is "Met (tests)" on automated evidence only: dictation has not been tried
in a real browser with a microphone. Nothing here enables posting or the sweeper, and none of it is pilot or launch
authorisation.

## 17. Operations after patch 1 (rule administration live)

- **What is live:** admins can list, create, version, activate and deactivate rules; donors can
  read active rules (none today). No donation route exists, so no rule affects anyone yet.
- **Monitoring:** each rule change writes one `AuditLog` entry (`entity: food_safety_rule`) with
  the admin's id and IP. Review `food_safety_rule.activated` entries against their approval
  references; an activation with no matching owner decision is an incident.
- **Recovery:** a wrongly activated rule is deactivated (`POST /admin/food-safety-rules/:id/deactivate`,
  audited). Rules are never deleted; versions are immutable.
- **Rollback of patch 1:** deactivate every active rule first, then
  `git apply -R docs/phases/patches/phase4-1-rule-routes.patch` (verify with `--check`). The
  collection and its audit entries remain and are harmless while unmounted. Patch 2 must be
  reversed first if it has been applied.
- **Data:** the approval reference is stored in the append-only audit log; it must not contain
  personal data (instruct admins; there is no automatic check).
- **Migration:** none. Indexes are built on model load (see §14).

## 18. Blockers (each needs the named approval; nothing below is assumed)

| Blocked work                               | Needs                                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Donation routes live (patch 2)             | Done: patches 2 and 5 applied 2026-12-22; `server.js` wired by patch 7 (§41). Mounted; each new post gets `SAFETY_RULE_MISSING` (no active rule, §48); key retries replay or get 409 |
| Real photo processing, metadata removal    | `sharp` installed (§33); storage `namespace` is patch 5; wired by patch 7 (`createDonationDependencies`, §41). It runs only for a post that passes every check, which none can today |
| Any posting in production                  | §8 items 4–5 (declaration text after legal review; categories), an active rule                                                                                                       |
| Client posting with `Idempotency-Key`      | Patch 3 applied 2026-12-22 (§41): the client functions exist, but Post food passes no `onSubmit`, so the Post food page does not call them; connecting it needs owner approval       |
| Automatic expiry (`expireOne`, scheduling) | §8 item 8 (D17 request-less audit)                                                                                                                                                   |
| Donor pages, routes, navigation, i18n      | Post food routed fail-closed (§40.2); My listings routed (patch 6, applied 2026-12-22). Admin rule page routed (patch 4)                                                             |
| Retention and deletion periods             | Owner and legal decision (§14)                                                                                                                                                       |

## 19. Hardening run (2026-12-21, after patch 1)

### 19.1 Patch 3: client `Idempotency-Key` (**applied 2026-12-22**, §41)

`patches/phase4-3-client-idempotency.patch`. It needs approval because it changes the Phase 2
file `client/src/lib/api.js`.

- `apiRequest(path, { headers })`: an optional map of extra headers. It is added to the first
  request and to the single retry after a token refresh, so a retried post keeps its key. It
  cannot replace `Authorization` or `Content-Type` (case-insensitive). Calls without `headers`
  send exactly what they sent before (tested).
- New `client/src/features/donations/donationsApi.js`: `newSubmissionKey()` (UUID),
  `createDonation({ data, photos, key })` (multipart; refuses a missing or malformed key before
  any request), `fetchMyDonations`, `cancelDonation`. No page uses it.
- Verified in a separate worktree: `git apply` clean, Prettier and ESLint clean, client suite
  320 passed with it applied (2 new `api.test.js` tests, 5 `donationsApi.test.js` tests).
  `git apply --check` passes against this tree.

The form must keep one key per listing for every retry, and start a new key after a 409
`IDEMPOTENCY_KEY_REUSED` or after a success.

### 19.2 Photo processor (batch 3 code, without the dependency)

`server/src/modules/donations/photoProcessor.js`: `createPhotoProcessor({ sharp })` returns the
`processPhoto` function the service expects. `sharp` is **injected**, not imported, so nothing
is installed. Settings: `limitInputPixels` 40 MP, `failOn: 'warning'`, first page only,
`rotate()` (applies, then drops, EXIF orientation), fit inside 2048 px, sRGB, JPEG quality 82,
no `withMetadata()`; `sharp.cache(false)` and `concurrency(1)` set once at construction.

The output is **checked, not trusted**: it must be a JPEG within the size and pixel limits, and
its bytes must contain no APP1 (EXIF/XMP), APP13 (IPTC) or COM segment; otherwise the photo is
refused. 16 unit tests use a fake `sharp`, including outputs that keep EXIF, return PNG, are too
large or throw.

Wiring (after `sharp` is approved and installed): `createPhotoProcessor({ sharp })` in
`server.js`, passed to `createApp({ donations: { processPhoto, … } })` (patch 2) (superseded:
§33.2 uses `createSharpPhotoProcessor()`, and patch 7 passes it from `donationDependencies.js`,
§41). One
integration test must then run real `sharp` on a JPEG carrying GPS EXIF and a PNG with a
`tEXt` chunk. Rollback: remove the wiring; stored photos stay private and readable.

### 19.3 Expiry write side and the request-less audit design (D17, **not implemented**)

`server/src/modules/donations/expireOne.js`: `createExpireOne({ audit })` returns the
`expireOne(id, at)` the runner calls. One transaction: a conditional update (`listed` and
`safeUntil ≤ at`, so a donor cancel and a second runner can never both win), then one audit
entry `{ action: 'donation.expired', entity: 'donation', ip: 'system' }` with no actor. A failed
audit write rolls the expiry back, so the next run retries it.

With the approved `recordAudit` every call is **refused** (unknown action, reserved IP), and the
donation stays `listed`: tested against the real audit service. Nothing calls it, and no
schedule exists. Tests also cover: one winner against a donor cancel, two runners at once,
batches across runs, and rollback on audit failure.

Proposed audit architecture for D17 (for the owner to decide; nothing below is implemented):

1. Add to `audit.constants.js` a `SYSTEM_ACTIONS` set: `donation.expired` now, `offer.expired`
   later (Phase 5). `buildAuditEntry` accepts `ip: 'system'` only for `admin.seeded` and actions
   in that set, and refuses an `actor` with `'system'`.
2. Entries stay append-only, written in the same transaction as the state change.
3. Each scheduled run logs `donation_expiry_run` with `{ due, expired, skipped, failed }`; no
   run logged for 3 intervals means the job stopped (alert).
4. Tests: system actions refused with a real IP or an actor; every other action still refuses
   `'system'`.

### 19.4 Security findings fixed in this run

| Finding                                                                                                           | Fix                                                                                          | Test                                                                                      |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Rule admin routes treated any 12-character string as an id (Mongoose accepts it as an ObjectId), querying with it | One `toObjectId` helper (24 hex characters, or an ObjectId) in both services and `expireOne` | `foodSafetyRules.test.js` and `donations.test.js`: 404 for `aaaaaaaaaaaa`, `abcdefghijkl` |
| Id parsing duplicated in two services                                                                             | Same helper                                                                                  | Same                                                                                      |

Reviewed without finding a defect: pagination (bounded page, unknown keys refused), multer
limits, photo type from bytes only, owner-or-admin reads with 404 for others, conditional
cancel, strict rule schemas, the donor rule list (category, storage, basis, version only), and
audit views (no rationale or citation text).

### 19.5 Client components added

`RuleAdminPanel.jsx` (not routed): loads the history (loading; error with retry; the fail-closed
empty state from `RuleHistory`), create and new-version forms, activation only through
`RuleActivationForm` with an approval reference, deactivation only after confirmation, server
refusals shown in the open form, a polite status message after each change, and focus moved to
each opened form's heading. Its API is injected (default `rulesApi.js`). 7 tests including axe.

### 19.6 Criteria re-evaluated (PHASE-4 §12)

| #   | Status  | Note                                                                              |
| --- | ------- | --------------------------------------------------------------------------------- |
| 1   | Met     | Unchanged                                                                         |
| 2   | Met     | Unchanged (tests through the isolated router)                                     |
| 3   | Partial | Refused by real `sharp` in unit tests (§32); not yet on a mounted route (patch 2) |
| 4   | Partial | Removed by real `sharp` in unit tests (§33); not yet on a mounted route (patch 2) |
| 5   | Not met | Write side built and race-tested (§19.3), but expiry cannot be audited until D17  |
| 6   | Met     | Now also tested against expiry                                                    |
| 7   | Met     | Unchanged                                                                         |
| 8   | Partial | Voice input not built; pages not routed                                           |
| 9   | Partial | Cannot be checked until pages exist                                               |
| 10  | Partial | `sharp` not installed                                                             |

Score unchanged: (4 × 1 + 5 × 0.5 + 0) / 10 = **65%**. Every remaining gap needs an approval
listed in §18.

## 20. Patch readiness and the smallest set of owner approvals (2026-12-21)

All patches are in [`patches/`](patches/), generated against this tree, and verified in a
separate git worktree (never applied here). Applied together in order 2 → 3 → 4 → 5: every
`git apply` clean; Prettier and ESLint clean; server **892** passed (32 files), client **331**
passed (13 files), Playwright **7/7** (with 2–4). Each passes `git apply --check` here.

| Patch                                                   | Files                                                                                                                                | Effect                                                                                                                                                                                         | Depends on | Risk if applied alone                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| 1 `phase4-1-rule-routes`                                | `app.js`, `audit.constants.js`                                                                                                       | **Applied** (approved)                                                                                                                                                                         | —          | —                                                                                 |
| 2 `phase4-2-donation-routes` (**applied 2026-12-22**)   | `app.js`, `audit.constants.js`, `donation.service.js`, `audit.service.test.js` (unknown-entity example), new `phase4-patch2.test.js` | Audit entity `donation`, actions `donation.created/cancelled`; `/donations` mounted **only** when `createApp({ donations })` is given, taking only `photoStore`, `processPhoto`, `useByCutoff` | 1          | None: `server.js` passes no `donations`, so no route exists until the wiring step |
| 3 `phase4-3-client-idempotency`                         | `client/src/lib/api.js` (+tests), new `donationsApi.js`                                                                              | `apiRequest({ headers })`; `Idempotency-Key` per listing                                                                                                                                       | —          | None: no page calls `donationsApi.js`                                             |
| 4 `phase4-4-admin-rules-route`                          | `routes.jsx`, `navigation.js`, `en.js` (one nav label), new routing test                                                             | **Applied** (approved 2026-12-21): admin page `/admin/food-safety-rules` and its nav item                                                                                                      | 1          | —                                                                                 |
| 5 `phase4-5-storage-namespace` (**applied 2026-12-22**) | `config/storage.js` (+tests)                                                                                                         | `createStorage(config, { namespace })`; `donation-photos` → Cloudinary `annmitra/donation-photos`, dev `.dev-uploads/donation-photos`; `documents` unchanged                                   | —          | None: default namespace keeps Phase 3 paths                                       |

Review of patch 2 in this run found and fixed: (a) the caller's `donations` object was spread
into the service, so a deployment could inject `declarationVersions` or a clock — now only the
three named dependencies are taken (tested); (b) the service kept literal audit names — it now
reads the new constants. New tests: 401/403 on the mounted routes and the shared upload budget
returning 429. Hindi and Punjabi get no new keys from patch 4 (English fallback, ADR-0009).

### 20.1 Approvals needed to finish Phase 4 (each independent unless noted)

| #   | Approval                                                                               | Unblocks                                      | Prepared                                                                           |
| --- | -------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------- |
| A   | Patch 4 — **approved and applied 2026-12-21**                                          | Admin rule administration in the UI           | Done                                                                               |
| B   | Patch 3                                                                                | Safe client retries                           | Patch + tests                                                                      |
| C   | Patch 5 — **applied 2026-12-22**                                                       | Private photo folder                          | Patch + tests                                                                      |
| D   | Install `sharp` — **done** (exact `0.35.6`, §33)                                       | Criteria 3, 4, 10                             | `photoProcessor.js` + fake tests; 8 real `sharp` tests run (not skipped)           |
| E   | Patch 2 (**applied 2026-12-22**) + wiring in `server.js` (§20.3; done by patch 7, §41) | Criterion 2 on the live app; donor pages      | Patch + tests; wiring needs D, C and F                                             |
| F   | ADR-0015 Q12 (`useByCutoff`) — **approved `start_of_day`, 2026-12-22**                 | E                                             | `USE_BY_CUTOFF` constant + tests (§37)                                             |
| G   | ADR-0015 D17                                                                           | Criterion 5                                   | `expireOne.js` + tests; §19.3 design                                               |
| H   | ADR-0015 §8 items 4–5 (declaration text after legal review; categories)                | Any real posting; criterion 9 for donor pages | —                                                                                  |
| I   | Donor page routing (after B, E) and voice input                                        | Criteria 8, 9                                 | Patch 6 (listings and cancel; needs B, E); posting page and voice: components only |
| J   | Retention periods                                                                      | Privacy runbook                               | —                                                                                  |

Smallest remaining path to 100% of PHASE-4 §12: **D, E (with C, F), G, H, I** (A is done). B and J are needed
for safe operation, not for a criterion.

### 20.2 `sharp` selection (registry checked 2026-12-21; installed 2026-12-22 as exact `0.35.6`, §33)

`sharp@0.35.6` (latest), `engines.node >= 20.9.0`; the project pins Node 22 (`.nvmrc`) and CI
runs `ubuntu-latest`, both covered by prebuilt binaries (`@img/sharp-linux-x64`,
`@img/sharp-win32-x64`, libvips 1.3.5). Install with an exact range in `server/package.json`
only, then `npm audit` (0 today) and the full CI. No native build tools are needed.

### 20.3 Wiring after C, F and E (exact code, not applied; D done 2026-12-22, §33)

> Applied 2026-12-22 by patch 7 (§41), with the three dependencies moved into
> `server/src/modules/donations/donationDependencies.js`. Posting is still refused.

```js
// server/src/server.js
import { createSharpPhotoProcessor } from './modules/donations/sharpPhotoProcessor.js';
import { USE_BY_CUTOFF } from './modules/donations/donation.domain.js';
const app = createApp({
  config,
  logger,
  emailSender,
  storage: createStorage(config),
  donations: {
    photoStore: createStorage(config, { namespace: 'donation-photos' }),
    processPhoto: createSharpPhotoProcessor(), // configures sharp once (§33)
    useByCutoff: USE_BY_CUTOFF, // 'start_of_day', ADR-0015 Q12 (approved 2026-12-22)
  },
});
```

Rollback: remove the `donations` option (routes disappear; stored donations and photos stay
private and intact), then `git apply -R` patch 2. Patch 5 can stay.

### 20.4 Client idempotency design (patch 3)

- One key per listing attempt, created when the donor opens the review step, kept in component
  state (not storage), reused for every retry: network error, timeout, 5xx, double click.
- Token refresh: `apiRequest` retries once after refresh with the same headers and the same
  `FormData`, so the server sees the same key and fingerprint.
- Fingerprint: SHA-256 of **canonical** JSON (keys sorted; fixed in this run so a re-serialised
  object cannot cause a false 409) plus each photo's bytes in order. Same data → 200 replay;
  different data or photos → 409 `IDEMPOTENCY_KEY_REUSED` (tests, including concurrent).
- After any edit to the form, after a 409 reuse error, or after success: a new key.
- Without patch 3 the server still accepts posts without a key (no deduplication).

### 20.5 Expiry: scheduler recovery and observability (design; D17 and scheduling not done)

- Interval: every 30 s (criterion 5), `batchLimit` 100, overlapping runs skipped (`running`
  guard), each donation in its own transaction (`expireOne`), failures isolated per donation.
- Recovery: no state is kept between runs; after a crash or deploy the next run finds every
  overdue `listed` donation by index `{ status, safeUntil }`. Multiple instances are safe (tested:
  two runners expire each donation once); a leader lock is only an efficiency choice.
- Observability: `donation_expiry_run` `{ due, expired, skipped, failed }` every run; alert on
  `failed > 0` for 3 consecutive runs, on `due ≥ batchLimit` for 10 runs (backlog), or on no run
  logged for 3 intervals (job stopped). `donation_expiry_failed` carries the id and error name only.

### 20.6 Operations checklist (for deploying any of the patches)

| Step                               | Check                                                                                                                                                                                                                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment                        | No new variables. Production already requires `CLOUDINARY_*`; patch 5 uses a new folder in the same account. Node 22.                                                                                                                                          |
| Indexes                            | Built on model load: `donations` (`location 2dsphere`, `{status,safeUntil}`, `{donor,createdAt}`, partial unique idempotency), `foodsafetyrules` (unique version, partial unique active pair). Verify with `db.collection.getIndexes()` after the first start. |
| Migration                          | None: no existing data changes; new collections only. The fingerprint change needs none (no stored donations exist).                                                                                                                                           |
| Backup                             | Covered by the existing MongoDB backup; Cloudinary photo folder by the account's backup policy (owner to confirm).                                                                                                                                             |
| Monitoring                         | Audit entries for every rule and donation change; log events listed in §14, §19.3, §20.5.                                                                                                                                                                      |
| Incident: wrong rule active        | Deactivate (audited); review `food_safety_rule.activated` entries against approval references.                                                                                                                                                                 |
| Incident: photo exposure suspected | Photos are served only through the owner/admin route with `no-store`; rotate Cloudinary keys; audit access logs.                                                                                                                                               |
| Rollback                           | Reverse patches in the opposite order (5 → 4 → 3 → 2), each with `git apply -R --check` first; patch 1 per §17.                                                                                                                                                |

## 21. Patch 4 applied; reliability and security pass (2026-12-21)

**Patch 4** was approved and applied (`git apply --check` then `git apply`, both clean). Added
verification in `client/src/features/donations/rulesPage.routing.test.jsx` (8 tests): a
signed-out visitor at the direct URL is sent to sign in; donor, NGO, partner and volunteer get
"Not available for your account" with no admin API call; the admin nav link opens the page by
keyboard focus and click; Hindi and Punjabi have no new key (English fallback, ADR-0009); axe
clean; a real create sends no state fields.

### 21.1 Defects fixed

| Defect                                                                                                                                    | Fix                                                                                            | Regression test                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Double click on "Yes, cancel" (`DonationList`) or on any rule write (`RuleAdminPanel`) sent two requests before React disabled the button | `useSingleFlight` hook: one write at a time                                                    | `donationList.test.jsx`, `ruleAdminPanel.test.jsx` (both fail with the guard removed — checked) |
| After a 409 the rule panel kept stale history                                                                                             | Reloads the list on 409                                                                        | `ruleAdminPanel.test.jsx`                                                                       |
| "Keep listing" stayed clickable during a cancel; confirmation row did not wrap on narrow screens                                          | Disabled while cancelling; `flex-wrap`                                                         | `donationList.test.jsx`                                                                         |
| `POST /admin/food-safety-rules/:id/deactivate` silently ignored any body                                                                  | Shared strict `deactivateFoodSafetyRuleSchema` checked after the id (404 first, as `activate`) | `foodSafetyRules.test.js`, `donations-schemas.test.js`                                          |

### 21.2 Failure paths now tested (`donations.test.js`, "failure paths")

Photo processing failure (400 `IMAGE_INVALID`, nothing stored, logged without the message);
storage failure mid-upload with cleanup failing too (503, no listing, orphan logged without its
key); audit failure with cleanup failing (500 code only, rolled back); cancel audit failure
(rolled back, still `listed`, retry succeeds once); photo read with storage down (503, no key or
path); no response ever contains a storage key, fingerprint, idempotency key or IP. Every error
body is checked for paths, keys, stack and raw error text. A mutation that adds the key to the
cleanup log fails two of these tests (checked).

Rule writes (`foodSafetyRules.test.js`, "Phase 4 security review"): state fields and operator
objects refused on create, version and activate with nothing changed; audit failure rolls back
create, version, activate and deactivate; no donor, NGO, volunteer or partner reaches a write;
inactive, guidance-only and deactivated rules never reach donors.

### 21.3 Patch readiness after this pass

Patches 2, 3 and 5 each pass `git apply --check` here. Applied together in a scratch worktree
of this exact tree (patch 1 and 4 included): Prettier and ESLint clean, server **908** (33
files), client **338** (13 files), Playwright **7/7**. Order: 2 needs 1 (applied); 3 and 5 are
independent. Applying them together does not bypass the declaration check (empty map; patch 2
ignores injected `declarationVersions`, tested), authorisation (401/403 tests) or audit
(every write still audited in its transaction).

### 21.4 Remaining gaps (not closable without an approval)

Real `sharp` decoding and metadata removal (only a fake is tested); Cloudinary folder
behaviour against the real service (only the request shape is tested); orphaned photos after a
failed cleanup have no sweep (logged only); expiry and its audit (D17); retention periods;
donor pages. Acceptance stays at **65%** (§19.6): patch 4 routes the admin page, but criterion
8 also needs donor pages and voice input, and criterion 9 needs donor pages.

**Status update (2026-12-26):** closed since: real `sharp` decoding and metadata removal (§33,
wired by patch 7), donor pages (2026-12-22, §40.2 and patch 6), and the expiry write side with its
audit (D17, §47.1–§47.2). Still open: Cloudinary against the real service, the orphan-photo sweep
(report only), the expiry sweeper (§47.3) and retention periods. Voice input (D8) was built
later the same day (§49.1). Current acceptance is in §16.

## 22. Repository-wide quality pass (2026-12-21)

### 22.1 Audit findings

| Finding                                                                                                                      | Class                                                | Action                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------- |
| No `TODO`/`FIXME`/`HACK`/`XXX`, `.only`, `debugger` or `console.log` in `server`, `client`, `shared`, `scripts`              | —                                                    | None needed                                                                |
| `.skip(` hits in `admin.service.js` and `donation.service.js`                                                                | False positive (MongoDB pagination)                  | None                                                                       |
| Photo limits defined twice (client `CLIENT_PHOTO_LIMITS`, server `PHOTO_LIMITS`), equal today but free to drift              | Confirmed defect (contract drift risk)               | One shared `DONATION_PHOTO_LIMITS`; both import it; shared test            |
| `DonationForm` could call `onSubmit` twice before `busy` arrived                                                             | Confirmed defect                                     | `useSingleFlight` in the form; hook unit-tested                            |
| Plan still listed patch 4 as pending (§18, §20.1)                                                                            | Confirmed defect (docs)                              | Updated                                                                    |
| `adversarial` test used a precision-losing literal                                                                           | Confirmed defect (lint)                              | Fixed                                                                      |
| Exports used only inside their own file (`distanceKm`, `ruleSummary`, `IST_OFFSET`, labels, `RULES_QUERY_KEY`, schema parts) | False positive (public for tests or reuse; not dead) | None                                                                       |
| No orphan-photo sweep (orphans after a failed cleanup are only logged)                                                       | Design limitation                                    | §22.4; listing Cloudinary keys needs a storage interface change (approval) |
| Real Cloudinary, D17, retention, declarations (`sharp`: installed, §33)                                                      | Pending approval                                     | §20.1                                                                      |

### 22.2 New tests in this pass

- `server/tests/integration/phase4-adversarial.test.js` (6, live mount and real audit): malformed
  JSON; a body over the 10 kB limit; prototype keys, constructor keys, arrays and operator
  objects for strings, a string `binding`, credentials in a citation URL, non-finite and
  out-of-range `maxHours`; forged, `alg: none`, altered and empty tokens (401); `PUT`/`PATCH`/
  `DELETE` are 404 and change nothing; the audit entry has a real actor and IP, no citation text,
  and the audit log refuses an update.
- `donations.test.js`: recovery after an interrupted create (photos stored, nothing committed):
  a retry with the same key creates one listing, the next is a replay.
- `useSingleFlight.test.js` (3); `donations-domain.test.js`: the shared photo limit.

### 22.3 Patch 6: donor "My listings" route (**applied 2026-12-22**, §41)

`patches/phase4-6-donor-listings-route.patch`: new `MyDonationsPage.jsx` (list and cancel only —
no posting), route `/donations/mine` behind `RequireRole([DONOR])`, a donor nav item and one
English label (`nav.myDonations`; Hindi and Punjabi fall back to English). Every cancel,
successful or not, invalidates the list, so a 409 shows the real state. 5 tests: donors-only
navigation, accessible list, 409 race shows the reason and reloads, load error with retry
(after the app's two 5xx retries), other roles and signed-out visitors never call the donation
API.

**Depends on patch 3** (`donationsApi.js`) at build time and **patch 2** at run time.
`git apply --check` passes here on its own (it only adds files and touches router, nav and
locale), but the page imports `donationsApi.js`, so it must not be applied before patch 3.
Application order for the whole set: **2 → 3 → 5 → 6** (5 is independent).

### 22.4 Operations reference

**Environment variables** (validated at start-up by `server/src/config/env.js`; Phase 4 adds
none): `NODE_ENV`, `MONGODB_URI`, `JWT_ACCESS_SECRET`, `CLIENT_ORIGIN`, `DEV_CLIENT_ORIGIN`,
`APP_BASE_URL`, `TRUST_PROXY`, `COOKIE_SECURE`, `COOKIE_SAMESITE`, `LOG_LEVEL`, `BCRYPT_ROUNDS`,
`MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `CLOUDINARY_CLOUD_NAME`,
`CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `RATE_LIMIT_WINDOW_MINUTES`,
`RATE_LIMIT_API_PER_IP`, `RATE_LIMIT_AUTH_PER_IP`, `RATE_LIMIT_LOGIN_PER_ACCOUNT`,
`RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT`, `RATE_LIMIT_CHANGE_PASSWORD_PER_USER`,
`RATE_LIMIT_UPLOADS_PER_USER` (also the donation photo budget once patch 2 is live).

**Index check after deploy** (mongosh, read-only): `db.donations.getIndexes()` must include
`location_2dsphere`, `status_1_safeUntil_1`, `donor_1_createdAt_-1` and
`one_donation_per_idempotency_key` (partial, unique); `db.foodsafetyrules.getIndexes()` must
include the unique `{category, storage, version}` and the partial unique
`one_active_rule_per_pair`. The model tests assert the same definitions.

**Orphan photos** (after `donation_photo_cleanup_failed`): `findOrphanPhotos` reports them from a list of stored keys (§23); it never deletes. A
sweep needs (a) a `list(prefix)` method on the storage interface (Phase 3 file, approval) and
(b) a rule for age (e.g. older than one hour and not referenced by any donation). Until then:
count `donation_photo_cleanup_failed` events; the photos are private and unreachable through
the API.

**Backup and restore check** (owner to schedule): restore the latest MongoDB backup to a scratch
cluster, run the index check above, count `auditlogs` and confirm the newest entry predates the
backup; confirm the Cloudinary account backup covers `annmitra/donation-photos` once patch 5 is
live. Not verified here: no backup environment is available to this repository.

**Smoke test after deploying patches** (each read-only except where noted): `GET /api/health` 200;
as admin `GET /api/v1/admin/food-safety-rules` 200; as donor `GET /api/v1/food-safety-rules`
returns `rules: []` until a rule is activated; with patch 2 wired, `POST /api/v1/donations` as a
donor returns 400 `DECLARATION_VERSION_INVALID` (no declaration approved) and stores nothing.

**Security event investigation:** audit entries are append-only (update refused, tested);
query `auditlogs` by `entity` (`food_safety_rule`, `donation`), `actor` and `ip`; logs carry
event names, error names, counts and (expiry only) a donation id; never error messages, storage keys or personal data.

**Retention, export and deletion:** no periods are set (owner and legal decision). Gaps: no
donation export, no deletion of cancelled or expired donations or their photos, audit entries
kept indefinitely.

### 22.5 Acceptance (unchanged at 65%)

No criterion changed: the remaining gaps (criteria 3, 4, 5, 8, 9, 10) each need an approval in
§20.1. Patch 6 would contribute to criteria 8 and 9 once applied, but voice input and the
posting page still depend on approved declaration text.

## 23. Recovery tooling and real-dependency tests (2026-12-21)

### 23.1 Orphan photo report

`server/src/modules/donations/orphanPhotos.js` — `findOrphanPhotos(entries, { now, minAgeMs })`
takes stored keys (`{ key, storedAt }`) and returns `{ orphans, referenced, tooRecent, invalid }`.

- **Report only:** never deletes. Deleting is an operator decision.
- Keys younger than `minAgeMs` (default 1 hour), or with no known age, are `tooRecent`, never
  orphans: photos are stored before the donation commits, so a young key may belong to a create
  in progress.
- Only well-formed photo keys (48 hex characters, `.jpg`/`.png`) are looked up; anything else is
  counted as `invalid` and never echoed. Lookups use `mongoose.trusted({ $in })` in batches of 500. There is no index on `photos.storageKey`, so a lookup scans `donations`; acceptable for a
  rare operator task, to revisit if the collection grows.
- Source of keys: the development folder `.dev-uploads/donation-photos` (file names and mtimes)
  works today; Cloudinary needs a listing call (storage interface change, owner approval) or an
  export from the Cloudinary console.
- Tests (`donations.test.js`, "orphan photo report", 3): a failed create's photo is found, a
  listed photo never is, recent and age-unknown keys are held back, malformed keys including
  `../../etc/passwd` and operator objects are counted as invalid; 1,201 keys across batches;
  bad arguments refused.

### 23.2 Real `sharp` tests (historical; now 8 tests, run and mandatory, §33)

`server/tests/unit/photoProcessor.sharp.test.js` imports `sharp` dynamically and skips its four
real-dependency tests when it is absent. **They have never run** (not installed), so their
assertions are unverified; they are reported as skipped, never as passed. Once `sharp` is
installed they prove: EXIF and GPS removed from a JPEG and orientation 6 applied (40 × 20 →
20 × 40); a PNG `tEXt` location dropped by re-encoding; a truncated JPEG refused; a 4000 px photo
downscaled to 2048 px. One test runs now: the hand-built PNG fixture is valid
(`inspectPhoto` accepts it) and carries its `tEXt` chunk.

Deployment check after installing `sharp`: run this file and require **0 skipped**; then the
smoke test in §22.4.

### 23.3 Phase 5 contradiction fixed in the plan

PHASE-5-PLAN §9.1 (donation states with `offering`) now states that it is option (a) of
decision C1 and describes what changes under the recommended option (b).

## 24. Final independent pass (2026-12-21)

### 24.1 Defects fixed

| Defect                                                                                                                                                                                  | Class                                                 | Fix and proof                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `findOrphanPhotos`: a key listed twice kept the age of its **last** entry, so an older duplicate after a younger one made an in-progress photo look orphaned                            | Confirmed (unsafe in the delete-adjacent direction)   | Duplicates keep the youngest or unknown age. Test "conservative with duplicates…" puts the older entry last; it **fails** with the old code (checked by reverting it) and passes with the fix |
| `findOrphanPhotos` trusted any truthy `storedAt`; an ISO string compared as `NaN`                                                                                                       | Confirmed (already safe by accident)                  | Only a `Date` counts as an age; a string, a future time (clock skew) or a missing one is `tooRecent`. Tested                                                                                  |
| Real-`sharp` truncated-JPEG test expected `PhotoProcessingError`, but the processor passes decoder errors through unwrapped (the service maps them to 400)                              | Confirmed (test would fail once `sharp` is installed) | Now expects any rejection, and first proves the truncated header still passes `inspectPhoto`, so it is the decoder that refuses                                                               |
| Real-`sharp` tests did not prove their inputs carried the metadata they check is removed                                                                                                | Confirmed (test quality)                              | Each now asserts the marker is present in the input first                                                                                                                                     |
| Plan §5–§9: test counts 47, 45, 56; item 3 "pre-decode checks only"; item 5 "no `expireOne`"; one paragraph garbled by an earlier formatter run; item I "components only"; log contents | Confirmed (stale docs)                                | Corrected against the code and current counts (50, 81; `photoProcessor.js`; `expireOne.js`; patch 6)                                                                                          |

### 24.2 Acceptance gaps with testable closure criteria (score stays 65%)

| #   | Gap                                                 | Closed when (all verifiable by command)                                                                                                                                                                                                                | Needs                       |
| --- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| 3   | Undecodable images refused only after real decoding | `npx vitest run tests/unit/photoProcessor.sharp.test.js` in `server`: 8 passed, **0 skipped** (met 2026-12-22, §33); with patch 2 wired, a new live test posting a truncated JPEG gets 400 `IMAGE_INVALID` (not written yet: needs the real processor) | D, then E                   |
| 4   | Metadata removal only proven with a fake            | Same file, 0 skipped (EXIF/GPS, orientation, PNG text); keys and photo access already met                                                                                                                                                              | D                           |
| 5   | Expiry has no audited path                          | D17 decided; `expireOne` wired; two concurrent sweeps over one due donation give exactly one `expired` and one `donation.expired` audit entry (test exists for the write side)                                                                         | G, then scheduling approval |
| 8   | Donor pages not routed; no voice input              | Patch 6 applied: `myDonations.routing.test.jsx` 5/5 and axe clean; a posting page routed with the approved declaration; mic shown only where `SpeechRecognition` exists, with the privacy notice, axe clean                                            | B, E, H, I                  |
| 9   | Pages cannot be checked until routed                | Playwright: donor flow from nav → list → cancel against the real server, no button without an effect, no Phase 5 element present                                                                                                                       | E, I                        |
| 10  | `sharp` not in `npm audit`                          | `npm audit` and `npm audit --omit=dev` both report 0 after installing `sharp`; all suites still pass                                                                                                                                                   | D                           |

### 24.3 Operational readiness review

| Area                     | State                                                                                                                                                                                                                        | Gap (owner)                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Monitoring               | Events to alert on: `donation_photo_cleanup_failed` (any), `donation_photo_processing_failed` (rate), `donation_expiry_failed` / `donation_expiry_run_failed` (any, once D17 lands), `donation_expiry_run` with `failed > 0` | No alerting system configured in this repository                              |
| Logs and privacy         | Verified in code: no error messages, storage keys, coordinates or personal data; audit entries hold no citation text (adversarial test)                                                                                      | —                                                                             |
| Storage cleanup          | Inline cleanup on failure (tested); orphan report (§23.1, report only)                                                                                                                                                       | Deleting reported orphans, and listing Cloudinary keys, need approval         |
| Interrupted creates      | Retry with the same key creates once (tested)                                                                                                                                                                                | —                                                                             |
| Audit failure            | Create and rule writes roll back if the audit write fails (tested)                                                                                                                                                           | —                                                                             |
| Backups and restore      | Check procedure in §22.4                                                                                                                                                                                                     | No backup environment available here; not verified                            |
| Rollback                 | Patches only add routes and files; rolling one back is `git apply -R` in reverse order 6 → 5 → 3 → 2; donations already created stay in MongoDB, unreachable through the API once patch 2 is removed                         | Data written under patch 2 has no removal path until retention is decided (J) |
| Deployment prerequisites | §20.6 checklist; indexes in §22.4; `sharp` deployment check in §23.2                                                                                                                                                         | D, E, F                                                                       |

Applied patches, checked 2026-12-21: patch 1 reverses cleanly (`git apply --check -R`). Patch 4
reverses cleanly except `rulesPage.routing.test.jsx`, which later work extended; to roll back
patch 4, reverse it with `--exclude` for that file and delete the file.

## 25. Implementation pass: commit outcome and data lifecycle (2026-12-21)

### 25.1 Defect fixed: photos removed after an unacknowledged commit

`create` removed the stored photos on **any** transaction error. MongoDB can report an error
(`UnknownTransactionCommitResult`) after the donation and its audit entry were committed; the
listing then pointed at deleted photos. Now, on error, `committed(id)` reads the listing and returns
`true` (found), `false` (not found) or `null` (the read failed):

| Outcome                                                             | Response                                     | Photos                            |
| ------------------------------------------------------------------- | -------------------------------------------- | --------------------------------- |
| `true`                                                              | 201 with the listing                         | kept                              |
| `null`                                                              | 500; `donation_commit_unknown` logged        | kept (possible orphan, see §23.1) |
| `false`, error labelled `UnknownTransactionCommitResult`            | treated as `null`: the commit may still land | kept                              |
| `false`, any other error (audit failure, validation, duplicate key) | as before; duplicate key → replay            | removed                           |

Tests ("unacknowledged commit", 4) run the real transaction and then throw. Each branch was
mutation-checked: making `true` fall through, making a failed read return `false`, or ignoring
the label each fails exactly one test. A client retry with the same `Idempotency-Key` after a 500
replays the listing if it did commit.

### 25.2 Data lifecycle audit

| Data                         | Created               | Changed                      | Removed                                 | Export                              | Gap                                              |
| ---------------------------- | --------------------- | ---------------------------- | --------------------------------------- | ----------------------------------- | ------------------------------------------------ |
| Donation                     | donor create          | cancel (donor); expire (D17) | never                                   | `exportMine` (design, below)        | Retention period (J)                             |
| Donation photo               | create, before commit | never                        | on failed create only; orphans reported | ids in export; bytes via `getPhoto` | Deleted with the donation once J is decided      |
| Cancel reason                | cancel                | never                        | never                                   | in export                           | Same as donation                                 |
| Idempotency key, fingerprint | create                | never                        | never                                   | **never exported** (internal)       | Could expire earlier than the donation (J)       |
| Audit entry                  | every write           | never (append-only, tested)  | never                                   | admin only                          | Retention (J); must outlive the record it audits |
| Food-safety rule             | admin                 | activate/deactivate          | never (versions kept)                   | admin list                          | None: history is the audit trail                 |
| User, organisation           | Phases 1–3            | Phases 1–3                   | Phases 1–3                              | Phases 1–3                          | Not changed by Phase 4                           |

**Export (implemented, not mounted):** `donations.exportMine({ userId })`: every listing of the
caller in any status, oldest first, in the public API shape plus `cancelReason`; never storage
keys, fingerprints, idempotency keys or IPs; read with a cursor in batches of 100, ordered by
`createdAt` then `_id`. 4 tests: statuses and another donor's data, empty history and a malformed
id (404), 250 records across batches with identical `createdAt`, and the cursor closed when a
record fails. Mounting it
(`GET /donations/mine/export`, donor, verified email, rate-limited) belongs to patch 2 or a later
patch and needs approval.

**Deletion and retention (design only; no period chosen):** once J sets a period, a job would, per
donation in a terminal state (`cancelled`, `expired`) older than the period, in one transaction:
remove the donation and write `donation.deleted` (new audit action: Phase 1 approval); after the
commit, remove its photos (failure → orphan, reported as today). Audit entries are kept for their
own period, which must be at least the donation period. Nothing is deleted today.

### 25.3 Stale comments fixed

`RuleAdminPanel`, `RuleForm`, `RuleHistory`, `rulesApi` and `copy.js` still said the rule admin
pages were "not routed" (patch 4 routes them); `DonationList` now points to patch 6.

### 25.4 Smaller fixes

- `cancel` and `expireOne` used Mongoose's deprecated `{ new: true }`; now `returnDocument: 'after'`
  (same behaviour; the deprecation warning is gone from the test run).
- The run of `donations.test.js` that exceeded 300 s did not reproduce: the file takes 19 s
  (slowest test 0.7 s) and exits with no open handles. A background run was killed for low
  system memory in the same period; memory pressure is the likely cause (not proven).

## 26. Audit pass: request errors, messages and test reliability (2026-12-21)

| Defect                                                                                                                                                                                                                                                                          | Fix                                                                                                                         | Proof                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RuleAdminPanel` and `DonationList` showed request failures with `messageFor`, whose unknown-code fallback is the **field** text "Check this field.": a network error, 500 or 429 pointed at no field, and the panel's `?? failed` fallback was unreachable for any coded error | `requestMessageFor(code)` in `copy.js`: the known message, else `REQUEST_FAILED`; `PANEL_LABELS.failed` removed (duplicate) | 6 new cases (`NETWORK_ERROR`, `INTERNAL_ERROR`, `RATE_LIMITED` in both components) **fail** with the old code and pass now; the old panel test only threw a bare `Error` with no code, which `apiRequest` never does |
| Codes the APIs return had no specific message: `IMAGE_INVALID`, `OUTSIDE_SERVICE_AREA`, `STORAGE_UNAVAILABLE`, `ORGANIZATION_NOT_VERIFIED`, `MAX_HOURS_INVALID`, `CITATIONS_INVALID`                                                                                            | Plain English messages; the two rule limits are read from `RULE_LIMITS`                                                     | `copy.test.js` (3)                                                                                                                                                                                                   |
| Playwright `signIn` helper returned before the sign-in finished; the admin-settings test then called `page.goto`, which can abort the login (failed twice on a machine with ~0.7 GB free)                                                                                       | The helper waits until the page leaves `/login` (test-only change to a Phase 3 file; no application behaviour changed)      | The test failed alone before and passes alone and in the full run after                                                                                                                                              |

Investigated, not code defects: a client test that took 797 s in one run takes 294 ms alone; the
machine had 679 MB free with memory compression active. The four tests flagged as having no
`expect` (Phase 1–3) assert through helpers (`login` expects 200; `findByRole` throws).

## 27. Backend audit pass (2026-12-21)

Checked, no defect: role guards on both rule routers and the donation router; owner checks
(`canReadDonation`, `canCancelDonation`, 404 for others); ids through `toObjectId`; `status` and
`page` query keys whitelisted; `$lte`/`$in` only via `mongoose.trusted` on server-built values;
cancel and expiry conditional on `status: listed` inside a transaction with their audit entry;
rules fail closed when inactive, uncited, of unknown basis or storage, or with invalid hours
(shared tests); Best Before never read; no rule seeded.

| Finding                                                                                                                                                                                   | Class                               | Action                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------------------- |
| `findOrphanPhotos` correctly checks references in every status, but nothing pinned it: a later `status: 'listed'` filter would report photos of cancelled and expired listings as orphans | Missing regression test             | Test added; it fails with such a filter (checked)   |
| `cancel` re-checked the reason against a literal `500`                                                                                                                                    | Duplicated constant                 | Uses `DONATION_LIMITS.notesMax` (same value)        |
| Donor copy "no verified rule" (ADR-0015 copy table) suggests AnnMitra verifies rules, while the approval reference is recorded text, not checked                                          | Resolved (§28)                      | Changed to "active rule"; owner approved 2026-12-21 |
| A donation past `safeUntil` stays `listed` (and cancellable) until an expiry sweep runs                                                                                                   | Design limitation (D17, scheduling) | None; reads already show the countdown              |

## 28. Rule wording: "active", not "verified" (2026-12-21, branch `phase-4`)

AnnMitra records the approval reference an admin types in; it does not check it, and it verifies
no legal compliance. The donor copy said "no **verified** rule", which implied otherwise.

- Changed in `client/src/features/donations/copy.js` (three strings): "no **active** rule for this
  food and storage" and "no food and storage combination has an **active** rule".
- `donations.test.jsx` now refuses "verified rule/food/safe/safety" in any Phase 4 copy; restoring
  the old string fails it (checked). "Your organisation must be verified" stays: Phase 3 does
  verify organisations.
- **Owner approved 2026-12-21:** ADR-0015 (copy table, "A pair without a rule") and PHASE-4.md §7
  (`/donations/new` row) now read "no active rule", matching the code. "Active" means an
  admin-configured rule is switched on; it is not a statement that AnnMitra verified legal or
  food-safety compliance. No other ADR-0015 decision changed.

## 29. Countdown announcement and patch 2 CORS (2026-12-21)

### 29.1 Defect fixed: misleading screen-reader countdown

`Countdown` announced the **lower** step: with 45 min left it said "30 min 00 s left", and below
10 min it said "less than 1 min left" (step 0 formatted as a fallback), while the screen showed
"9 min". Screen-reader users were told less time than the donor declared, or a wrong figure.

Now it announces an upper bound that is always true: "less than 10 min / 30 min / 1 h left", then
whole hours ("less than 3 h left" at 2 h 30 min). It still changes only when a step (PHASE-4 §8:
1 h, 30 min, 10 min, ended) is crossed, so announcements stay coarse. `announceStep` is replaced
by `announceBound` and `formatBound`. Tests: bounds at each step, a sweep proving the bound is
always above the time left, and the live text at 9 min; restoring the old text fails the test.

### 29.2 Patch 2 defect fixed: CORS refused `Idempotency-Key`

The `/api/v1` CORS configuration allows only `Content-Type` and `Authorization`. Patch 3 sends
`Idempotency-Key` on `POST /donations`, so a client on another origin (same-site production
deployment, PHASE-2-PLAN) would have every posting preflight refused. Development (Vite proxy,
same origin) and the test suites never exercised it.

Patch 2 now adds `Idempotency-Key` to `allowedHeaders`, updates the Phase 2 baseline assertion
in `http-baseline.test.js` (the exact header list), and adds a preflight test; the test fails
without the header (checked). **This is a change to approved Phase 2 CORS behaviour and is part of
what approving patch 2 approves.**

Whole set verified in a scratch worktree (patches 2 → 3 → 5 → 6, then removed): format and lint
clean; server 931 passed, 4 skipped (real `sharp`); client build; Playwright 7 passed; client 362
passed and 1 failed: `phase3.test.jsx` "settings: provisional labels…" (Phase 3, not touched by any
patch) failed once under full-suite load with ~1 GB free, and passed when rerun alone and as a
whole file (twice) in the same tree. Recorded as an unexplained intermittent failure, not a pass.

During that run the scratch worktree's root `node_modules` junction was replaced by a plain folder
holding only `.vitest-cache`; recreating the junction fixed the module errors. The main
repository's `node_modules` was unaffected.

## 30. Frontend accessibility pass and status by category (2026-12-22)

### 30.1 Defects fixed

| Defect                                                                                                                                         | Fix                                                                                                                                  | Proof                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| `PhotoPicker`: removing a photo removed the focused button, so keyboard focus fell to the page body (`inputRef` existed but was unused)        | Focus moves to the file input after a removal                                                                                        | Test asserts focus; fails without the fix (checked) |
| `PhotoPicker`: a device-side refusal (HEIC, wrong type, over 5 MiB, more than 4) was shown but never announced, and an older form error hid it | The refusal renders with `role="alert"` and takes precedence; form errors stay unannounced (the form's error summary announces them) | 2 tests; removing the role fails both (checked)     |
| Hard-coded `maxLength` 80, 500, 40, 200 duplicated `DONATION_LIMITS` / `RULE_LIMITS` (equal today, free to drift)                              | Read from the shared constants                                                                                                       | Tests assert the attributes equal the constants     |
| `RuleActivationForm` keyed citations by source and provision; two identical citations gave duplicate React keys                                | Keyed by position (static list)                                                                                                      | Test renders two identical citations                |

### 30.2 Dependency findings (verified on this machine)

- (State on 2026-12-21; superseded by §33.) `sharp` is in no `package.json`, not in `package-lock.json`, not installed globally, and
  `import('sharp')` fails with `ERR_MODULE_NOT_FOUND`. The 4 real tests in
  `photoProcessor.sharp.test.js` skip for that reason only. Running them needs an install (even an
  unsaved one in a scratch copy), which is an owner decision.
- Cloudinary (Phase 3 `storage.js`): uploads, reads and deletes use the `authenticated` delivery
  type through the signed REST API; there is no listing call, so orphans in Cloudinary cannot be
  enumerated by the app (§23.1).
- MongoDB: create, cancel and expiry use multi-document transactions, so production needs a
  replica set (Atlas provides one); the tests use `MongoMemoryReplSet`.

### 30.3 Phase 4 status by category

| Category                                                 | Items                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Implemented and tested, in production code paths      | Rule API (patch 1) and admin rule page (patch 4); shared domain, schemas, safety check and transitions; rule versioning, activation and history; copy and wording ("active rule")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2. Implemented and tested, **not production-integrated** | Donation model, service and routes (patches 2 and 7 applied: mounted, posting refused); storage namespace (patch 5; `donation-photos` used via patch 7); client idempotency and API (patch 3, applied, not called by Post food); donor listings page (patch 6, applied); donor form and components; photo validation (upload size and count limits in the route; header and pixel checks in the service, after the declaration check) and the `sharp` processor (real `sharp` 0.35.6; supplied through `server.js` since patch 7, but processing is reached only after the declaration and rule checks pass, which no post can currently pass); `expireOne` and `expiryRunner`; `exportMine`; `findOrphanPhotos` |
| 3. Pending owner approval                                | Connecting Post food's submit (patches 2, 3, 5, 6 and 7 approved and applied 2026-12-22, §40–41); D17; P1 categories; C1–C4 storage rules; export route; storage listing and orphan deletion; voice input                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 4. Pending legal review                                  | Declaration wording (ADR-0015 §8 items 4–5); any rule's citations and approval before activation; retention periods                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 5. Pending external infrastructure or dependency         | Cloudinary account and folder; MongoDB replica set; monitoring and alerting; backups                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 6. Not implemented                                       | Voice input; posting page routing; expiry scheduling; retention and deletion jobs; export route; orphan deletion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## 31. Real `sharp` test readiness (2026-12-22; nothing installed)

### 31.1 Requirements (checked on this machine and in the npm registry, read-only)

| Item                   | Value                                                                             | Source                          |
| ---------------------- | --------------------------------------------------------------------------------- | ------------------------------- |
| `sharp@0.35.6` engines | `node >= 20.9.0`                                                                  | `npm view sharp@0.35.6 engines` |
| Windows binary         | `@img/sharp-win32-x64@0.35.6`, `os: win32`, `cpu: x64` (prebuilt; no build tools) | `npm view`                      |
| This machine           | Node **v26.15.1**, npm 11.21.3, win32 x64                                         | `node -v`                       |
| Project / CI           | `.nvmrc` = 22, CI `node-version-file: .nvmrc`; root `engines.node >= 22.12.0`     | repo files                      |

Node 26 satisfies the `engines` range, but `sharp` has **not been run on Node 26** here; only a
real run proves the binary loads. Note that local test runs use Node 26 while CI uses Node 22.

### 31.2 Test review: what the real tests prove, and gaps fixed

The fake-based tests (`photoProcessor.test.js`, 16) prove the processor's own checks: the output
is re-inspected and refused if it is not a JPEG, too large, mismatched or carries any APP1–APP15
or COM segment. That final check is what stops location data leaking even if `sharp` misbehaved.
They cannot prove that real `sharp` produces acceptable output. Gaps found in the real tests,
fixed (still unverified: they skip):

| Gap                                                                                                                                                                                        | Fix                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header claimed the pixel limit was proven; no test does                                                                                                                                    | Header corrected: `inspectPhoto` enforces it before decoding (tested without `sharp`); `limitInputPixels` is a second guard, not separately tested |
| GPS presence in the input was not proven (only the `Make` tag)                                                                                                                             | Asserts the input EXIF contains the GPS IFD pointer (`0x8825`)                                                                                     |
| Input orientation 6 not asserted, so the rotation check could pass for another reason                                                                                                      | Asserts `orientation === 6` on the input                                                                                                           |
| "Without enlarging small ones" was in a test name, untested                                                                                                                                | 300 × 200 stays 300 × 200                                                                                                                          |
| PNG output not checked for metadata segments or size                                                                                                                                       | Asserts no segments and 8 × 8                                                                                                                      |
| **Risk of false refusal:** the processor refuses any APP2 segment, which also carries ICC colour profiles; if `sharp` kept a phone's Display P3 profile, every such photo would be refused | New test: a P3-profiled JPEG is accepted and stored without a profile                                                                              |

Now 1 test runs (fixture validity) and 5 skip.

### 31.3 Isolated procedure (owner runs it after approving a temporary install)

Never install into the main repository or into a worktree whose `node_modules` is a junction to
it: that writes into the main `node_modules`. Use an external folder and link only `sharp` into a
worktree's own `server\node_modules`. The resolution mechanics were verified on 2026-12-22 with a
local stand-in package (not an install): a test in the worktree imported it from the external
folder, its own dependency resolved there, and the main repository had no `sharp` afterwards.

```powershell
# From C:\dev\AnnMitra. $s: any empty scratch folder outside the repository.
$s = "$env:TEMP\annmitra-sharp"; $ext = "$s\ext"; $wt = "$s\wt"; $repo = (Get-Location).Path
New-Item -ItemType Directory -Force $ext | Out-Null
Push-Location $ext; npm init -y | Out-Null
npm install sharp@0.35.6 --no-package-lock --no-audit --no-fund   # the only install; outside the repo
Pop-Location

git worktree add --detach $wt HEAD
$files = @(git ls-files -m) + @(git ls-files --others --exclude-standard)
foreach ($f in $files) { $d = Join-Path $wt $f; New-Item -ItemType Directory -Force (Split-Path $d) | Out-Null; Copy-Item $f $d -Force }
foreach ($d in '', 'client', 'shared') { cmd /c mklink /J "$wt\$d\node_modules" "$repo\$d\node_modules" }
New-Item -ItemType Directory -Force "$wt\server\node_modules" | Out-Null   # a real folder, not a junction
cmd /c mklink /J "$wt\server\node_modules\sharp" "$ext\node_modules\sharp"

Push-Location "$wt\server"
npx vitest run tests/unit/photoProcessor.sharp.test.js   # required: 6 passed, 0 skipped
npx vitest run tests/unit/photoProcessor.test.js         # fakes still pass
Pop-Location

# Clean up: remove junctions first (never delete through them), then the worktree and folder.
cmd /c rmdir "$wt\server\node_modules\sharp"
foreach ($d in '', 'client', 'shared') { cmd /c rmdir "$wt\$d\node_modules" }
git worktree remove --force $wt; Remove-Item $s -Recurse -Force
Test-Path "$repo\node_modules\sharp"   # must be False
```

Interpretation: any failure is a real finding (record it; do not edit the test to pass). A
failure of the colour-profile test means the processor would refuse those photos and must be
changed before patch 2 goes live. Passing proves behaviour for `0.35.6` on this Node version
only; CI on Node 22 must repeat it after the real install (approval D in §20.1).

### 31.4 Patches rechecked

Patches 2, 3, 5 and 6 each pass `git apply --check`. Tracked Phase 1–3 files they change:
patch 2 `app.js`, `audit.constants.js`, `audit.service.test.js`, `http-baseline.test.js` (CORS
`Idempotency-Key`, §29.2); patch 3 `client/src/lib/api.js` and its test (adds an optional
`headers` option, defaults unchanged, cannot replace `Authorization` or `Content-Type`); patch 5
`server/src/config/storage.js` and its test; patch 6 `routes.jsx`, `navigation.js`, `en.js`.
Order 2 → 3 → 5 → 6; no conflicts.

## 32. Real `sharp` run (2026-12-22, owner-approved temporary isolated install)

Followed §31.3: `sharp@0.35.6` installed only in an external scratch folder (5 packages:
`sharp`, `@img/sharp-win32-x64`, `@img/colour`, `detect-libc`, `semver`), linked into a scratch
worktree's real `server\node_modules`. **Node v26.15.1, win32 x64, sharp 0.35.6, libvips
8.18.8.** Afterwards the links, worktree and folder were removed, and the main repository was
compared with a baseline taken before the install: all `package.json` / `package-lock.json`
hashes identical, all four `node_modules` listings identical, no `sharp` or `@img` present, and
`import('sharp')` from `server` fails with `ERR_MODULE_NOT_FOUND`. `sharp` remains **not a
dependency**; approval D (permanent install) is still pending.

### 32.1 Result: 7 passed, 0 skipped (after one fix)

| Behaviour                                    | Real-`sharp` evidence                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| EXIF and GPS removed                         | Input proven to carry EXIF with the GPS IFD and a `Make` tag; output has no APP segment, no `Make` text, `metadata().exif` undefined |
| Orientation applied                          | Input orientation 6, 40 × 20; output 20 × 40 with no orientation tag                                                                 |
| PNG text removed                             | `tEXt` location absent from the JPEG output; no segments; 8 × 8                                                                      |
| Colour profile                               | Display P3 JPEG (APP2 present) accepted; output has no APP2 and no ICC profile, so phone photos are **not** falsely refused          |
| Corrupted images                             | Scan data cut short with an end marker: refused (after the fix below); cut without an end marker: refused                            |
| Strict decoding does not refuse valid photos | Progressive JPEG and transparent (RGBA) PNG accepted, 120 × 80, no segments                                                          |
| Downscaling                                  | 4000 × 1000 → 2048 × 512; 300 × 200 unchanged                                                                                        |

### 32.2 Defect found and fixed: corrupt JPEG data was accepted

First run: 5 passed, 1 failed. The old truncation test failed at its own premise (`inspectPhoto`
already refuses a file cut in half), which hid the real gap. Probing showed that with
`failOn: 'error'`, a JPEG whose **scan data** was cut short but closed with an end marker passed
`inspectPhoto` and was **accepted** by the processor, which stored a partly blank picture
(`failOn: 'truncated'` and `'error'` accepted it; `'warning'` refused it with "Corrupt JPEG data:
premature end of data segment"). Fix: `photoProcessor.js` uses `failOn: 'warning'`; the fake test
pinning the option is updated; the real test now builds that exact input and also checks a file
cut without an end marker. With `failOn: 'error'` restored the new test fails (checked).

Remaining limits: proven on Node 26 and this one `sharp`/libvips build; CI on Node 22 must
repeat it after approval D. Real camera files (HEIC excluded, unusual JPEG encoders) were not
tested; `failOn: 'warning'` may refuse a photo whose only defect is a decoder warning, which the
donor sees as 400 `IMAGE_INVALID`.

## 33. `sharp` as a production dependency (approval D, 2026-12-22)

### 33.1 Dependency change

- `server/package.json`: `"sharp": "0.35.6"` — **exact pin** (the other dependencies use `^`): it
  is a native package, and the behaviour verified in §32 (including `failOn: 'warning'`
  refusing corrupt scan data) belongs to this build (libvips 8.18.8).
- `package-lock.json` (workspace lock, via `npm install sharp@0.35.6 --save-exact -w server`):
  adds `sharp`, `@img/colour`, `@emnapi/runtime` and the optional per-platform
  `@img/sharp-*` / `@img/sharp-libvips-*` packages (npm installs only the matching one).
  `detect-libc` and `tslib` were already locked as dev-only and are now also production (their
  `"dev": true` flags removed). No existing version changed; no other dependency changed.
- No `.npmrc`, Dockerfile or `--ignore-scripts`/`--omit=optional` setting exists that would skip
  the platform binary. CI (`ubuntu-latest`, `npm ci`, Node from `.nvmrc` = 22) resolves
  `@img/sharp-linux-x64` and `@img/sharp-libvips-linux-x64` from the lock.

### 33.2 Composition

`server/src/modules/donations/sharpPhotoProcessor.js` is the only module that imports `sharp`:
`createSharpPhotoProcessor()` applies `configureSharp` (`cache(false)`, `concurrency(1)`, which
are process-wide) **once per `sharp` instance** (a `WeakSet` guard), then returns
`createPhotoProcessor({ sharp })`. `photoProcessor.js` stays dependency-free and is tested with
fakes. The earlier §20.3 wiring example called `createPhotoProcessor({ sharp })` directly and
would never have applied those settings; it now uses the factory.

**Superseded 2026-12-22 (§41): patch 7 wires `server.js`.** Before that, the donation routes were not mounted (patch 2 applied, `server.js` not wired; Q12 approved), and
`createApp` has no `donations` option until patch 2. `server.js` adds
`processPhoto: createSharpPhotoProcessor()` as part of the §20.3 wiring. Until then the server
never loads `sharp` (nothing imports the factory).

### 33.3 Tests

`photoProcessor.sharp.test.js` now imports `sharp` statically: a missing `sharp` **fails** the
file instead of skipping it. 8 tests: the 7 real behaviour tests of §32 plus the factory (after
two calls `concurrency()` is 1, the cache maximums are 0, the processor works).
`photoProcessor.test.js` adds a fake-based test that the settings are applied once across two
calls; it fails without the guard (checked).

### 33.4 Operational requirements

- Supported platforms are those with a prebuilt `@img/sharp-*` binary (Linux x64/arm64 glibc and
  musl, Windows x64, macOS); no build tools. Node `>= 20.9.0` (project: 22).
- Memory: `concurrency(1)` gives each image one libvips thread and `cache(false)` keeps no cache;
  a donation's photos are processed one at a time (§34), but separate requests still decode in
  parallel (bounded by the per-user upload limiter and Node's libuv thread pool, default 4). Input
  is limited to 5 MiB and the pixel limit before decoding; 10 s processing timeout.
- After any `sharp` upgrade: rerun `photoProcessor.sharp.test.js` (must be 8 passed) and keep the
  pin exact.

### 33.5 Not verified locally

- **Node 22:** this machine has only Node 26.15.1 and no version manager. Running Node 22 from
  npm's cache was not permitted in this session. The first CI run on `ubuntu-latest` with Node 22
  is the required check: the server job must report `photoProcessor.sharp.test.js` 8 passed.
- Real phone photos from different devices were not tested (generated fixtures only).

## 34. Final review of the `sharp` integration (2026-12-22)

### 34.1 Verified

- **Lock consistency:** `npm ls sharp semver detect-libc --omit=dev` resolves `sharp@0.35.6` →
  `detect-libc@2.1.2`, `semver@7.8.6` (deduplicated with `jsonwebtoken`'s) with no errors. Every
  `@img/sharp-*` binary entry is `optional` with `os`/`cpu` (and `libc` on Linux) set, so `npm
ci` installs only the matching one. An `ajv` "invalid" in `npm ls --all` is under the client's
  `@hookform/resolvers`, untouched by this change (no `ajv` lines in the lock diff).
- **Node 22 (metadata only):** `sharp` and `@img/sharp-linux-x64`/`-win32-x64` declare
  `engines.node >= 20.9.0`; the project requires `>= 22.12.0` (`.nvmrc` 22). A run on Node 22 has
  still not happened locally (§33.5).
- **CI:** `npm ci` then `npm test` (all workspaces) on `ubuntu-latest` with Node 22, so the 8
  real tests run on every push; glibc binary `@img/sharp-linux-x64` matches `ubuntu-latest`.
- **Configuration:** `createSharpPhotoProcessor` applies `cache(false)`/`concurrency(1)` once per
  `sharp` instance (fake test fails without the guard); only it imports `sharp`.
- **Tests:** the real file imports `sharp` statically (cannot skip); `photoProcessor.test.js`
  stays fake-based, except its one factory test, which loads the factory module (and so `sharp`)
  through a dynamic import but passes a fake.
- **Licence:** `@img/sharp-libvips-*` is LGPL-3.0-or-later (`sharp` itself Apache-2.0), linked
  as a separate shared library; recorded for the owner's licence review, not a decision.

### 34.2 Defect fixed: a donation's photos were decoded in parallel

`create` ran `processPhoto` for all photos with `Promise.all`. `sharp.concurrency(1)` limits
libvips threads per image only, so up to 4 images were decoded at once. Measured with real
`sharp` 0.35.6 on Node 26 (4 × 24 MP JPEGs of 138 KiB each, all accepted by `inspectPhoto`):

| Processing          | Extra peak RSS | Time   |
| ------------------- | -------------- | ------ |
| Parallel (old)      | 166–168 MB     | ~0.4 s |
| One at a time (new) | 44 MB          | ~0.9 s |

Fix: a `for … of` loop in `donation.service.js` (same order, same all-or-nothing behaviour).
Test: the fake processor records how many photos are in flight; the new test requires a maximum
of 1 and stored order matching the input; it fails with `Promise.all` restored (checked). Cost:
up to ~0.5 s more per worst-case post. Separate concurrent requests can still decode in
parallel; bounding that (a process-wide queue) is a later operational decision, not done.

### 34.3 Remaining risks

Node 22 runtime unverified until CI (superseded: verified locally on 22.24.0, §41.4; CI still not run); real device photos untested; parallel decoding across
requests; LGPL licence review.

## 35. Accessibility and test-stability pass (2026-12-22)

### 35.1 Field errors linked to their fields

Four donation-form messages were shown next to their fields but not linked to them, so a screen
reader moving to the field did not hear the error (the error summary still listed them):
storage (`DonationForm`), food category (`DonationForm`), allergens (`DonationForm`) and the
packaged-label conditions (`PackagedLabelFields`). Each message now has an id and the field (or
its fieldset) points to it with `aria-describedby`, only while the error shows. Tests:
`donationForm.test.jsx` "links each field error to its field…" (fails with the storage link
removed, checked) and `donations.test.jsx` "reads the label-condition error as the checkboxes'
description".

### 35.2 Full-app routing tests timed out under load

Two tests in `rulesPage.routing.test.jsx` render the whole app (one renders it once per role,
four times) and took 5.5–6.3 s in a full client run with little free memory, failing on the 5 s
default; alone they pass in under 1 s each. That describe block now allows 20 s; no assertion
changed.

### 35.3 Reviewed, no change

- Phase 4 screens have no animation or transition classes, so reduced motion needs nothing.
- `FoodPairSelector` is used only by its own tests; `DonationForm` renders its own selector and
  imports only `availablePairs` from that file. It is left in place (deleting existing work needs
  the owner); both fail closed the same way.

## 36. Isolated integration run of patches 2 → 3 → 5 → 6 (2026-12-22)

A disposable worktree at HEAD `a91d862` received a copy of every modified and untracked file
(79, byte-identical to the main tree), then the four patches with `git apply` in order 2, 3, 5, 6. All applied cleanly with no edits; the patch files were not changed. Run on Node 26.15.1:

| Check                                      | Patched worktree                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------------------- |
| `format:check`, `lint`, `git diff --check` | pass                                                                                   |
| Shared                                     | 302 passed                                                                             |
| Server (`--maxWorkers=1`)                  | 940 passed, 0 skipped (925 + 15 patch tests)                                           |
| Client (`--maxWorkers=1`)                  | 368 passed (356 + 12 patch tests)                                                      |
| `npm run build`                            | pass, PWA precache 75 entries                                                          |
| Playwright                                 | first run 1 failed (sign-in wait, below), 2 passed, 4 not run (serial); rerun 7 passed |

At that time, even with all four patches, `server.js` passed no `donations` option, so the donation
routes were not mounted (superseded by patch 7, §41); the only Use-by cut-off in the patches is `start_of_day` in patch 2's own test
fixture, not a decision. The worktree was removed and the main tree's status matched the
snapshot taken before.

**E2E sign-in wait.** `signIn` in `client/e2e/verification.spec.js` waited with Playwright's 5 s
default; right after a build on this machine, sign-in (password hashing) took longer, and serial
mode then skipped the rest. The wait now allows 15 s; no assertion changed. Main tree: 7 passed.

**Node 22.** No Node 22 or version manager is installed on this machine (only Node 26.15.1), so
nothing has run on Node 22; the procedure in §33.5 still stands.

## 37. Owner decisions Q12 and patch 2 CORS; combined patch run (2026-12-22)

### 37.1 Decisions recorded

The owner approved, on 2026-12-22: **Q12 = `start_of_day`** (ADR-0015 §8 item 6) and **patch 2's
CORS change** (`Idempotency-Key` in `allowedHeaders`; origins, methods and credentials
unchanged). Both are recorded in ADR-0015's status block, the Q12 rows, and the decision index.
The rest of patch 2, and patches 3, 5 and 6, were **not** approved at that point (patches 2 and 5
were approved and applied later that day, §40; 3 and 6 were approved and applied after that, §41).

### 37.2 Q12 in code

- One interpretation: the client sends the raw `YYYY-MM-DD` from the date input (no zone
  conversion); the shared schema accepts only a real calendar date; the server and shared
  validator call `useByLimit(useBy, policy)`, which uses UTC arithmetic only (00:00 IST =
  18:30 UTC the previous day). Refused when `now >= limit`; `safeUntil` may equal the limit.
- New `USE_BY_CUTOFF = 'start_of_day'` in `server/src/modules/donations/donation.domain.js`: the
  single server constant planned in §7.2. Since patch 7 (§41), `donationDependencies.js` imports
  it and `server.js` passes it to the donation service. The service and shared code still
  require the policy as an explicit argument (no default).
- Tests added: shared `donations-safety.test.js` (±1 ms around 00:00 IST, equal representations
  of one instant, leap day, month and year ends, exact policy strings, malformed dates, machine
  time zone switched at runtime); server `donations.domain.test.js` (the constant's value and
  limit). `donations.test.js` now defaults to the constant. Mutation: changing the boundary
  `<=` to `<` fails two tests (checked). The shared suite also passed with `TZ=UTC`,
  `America/Los_Angeles` and `Pacific/Kiritimati`.

### 37.3 Isolated runs (disposable worktree, removed; Node 26.15.1)

Copied 79 modified/untracked files (byte-identical), then `git apply` with unchanged patch files.

| Run                                                         | Result                          |
| ----------------------------------------------------------- | ------------------------------- |
| Patch 2 only: `phase4-patch2`, `http-baseline`, `donations` | 133 passed                      |
| Patch 2 only: full server                                   | 937 passed, 0 skipped           |
| 2 → 3 → 5 → 6: format, lint, `git diff --check`             | pass                            |
| 2 → 3 → 5 → 6: shared / server / `sharp` file               | 320 / 941 / 8 passed, 0 skipped |
| 2 → 3 → 5 → 6: client / Playwright                          | 368 / 7 passed                  |
| 2 → 3 → 5 → 6: build                                        | pass, PWA precache 75 entries   |

At that time, `server.js` passed no `donations`, so no donation route existed (superseded by patch 7,
§41), and
the shared declaration map is empty, so a mounted route would still refuse every post
(`DECLARATION_VERSION_INVALID`, patch 2 test "fails closed when mounted").

### 37.4 Review notes (no defects found)

- Patch 2: takes only `photoStore`, `processPhoto`, `useByCutoff` from the caller; declaration
  versions, clock and audit writer are fixed in `app.js`. Its own fixture uses
  `'start_of_day'`, the approved value. Rollback: remove the `server.js` `donations` option, then
  `git apply -R`.
- Patch 3: extra headers cannot replace `Authorization` or `Content-Type`; the same key and
  `FormData` are rebuilt for the retry after a token refresh.
- Patch 5: namespaces are a frozen allow-list checked with `Object.hasOwn`; with no namespace
  the Phase 3 folder and paths are unchanged.
- Patch 6: route behind `RequireRole([DONOR])`; the server still filters by the signed-in donor;
  the page has no posting control.

### 37.5 Operational checklist before any live posting

Patches 2, 3, 5, 6 and 7 applied (§40–41); owner approval to connect Post food's submit;
Cloudinary credentials
and the `annmitra/donation-photos` folder kept private; MongoDB replica set (transactions);
the first Node 22 CI run green; an approved declaration version (§8 item 5); at least one
owner-approved, cited, activated rule (C2–C4); D17 before any expiry scheduling; retention
periods; monitoring of `donation_photo_processing_failed` and orphan-photo logs; backups.

## 38. Patch 2 test hardening, exact refusals, rollback test (2026-12-22)

### 38.1 Patch 2 regenerated (tests only)

Two tests in `phase4-patch2.test.js` posted a nearly empty body and asserted only `400`, which
an ordinary schema error satisfies. Patch 2 is regenerated: every hunk is unchanged except that
test file (6 files, 260 insertions, 6 deletions). Through the real `app.js`, with a fully valid
request (it needed `batchNumber`, which the old tests never reached):

| Case                                                   | Exact result                                           |
| ------------------------------------------------------ | ------------------------------------------------------ |
| Real (empty) declaration map                           | `declaration.version:DECLARATION_VERSION_INVALID`      |
| Injected `declarationVersions` with a matching version | same: `app.js` ignores it                              |
| Unknown version; Use-by passed; label storage mismatch | same: the declaration check runs before the rule check |
| Best Before only                                       | `items.0.packaged.useBy:USE_BY_DATE_REQUIRED` (schema) |

Each also asserts no `Donation`, no `donation` audit entry and no stored photo. The test
fixture uses `USE_BY_CUTOFF` instead of a literal. Mutation: passing `declarationVersions`
through in `app.js` fails the injected-map test (checked).

### 38.2 Exact food-safety refusals (main tree, test only)

Because the declaration gate comes first in production, the rule refusals are proven at the
router with the test-only declaration (`donations.test.js`): inactive rule, non-binding
citation and rule for another storage → `SAFETY_RULE_MISSING`; Use-by already passed →
`USE_BY_DATE_PASSED`; label storage mismatch → `PACKAGE_STORAGE_MISMATCH`; opened package →
`PACKAGE_CONFIRMATION_REQUIRED`; Best Before only → `USE_BY_DATE_REQUIRED`. Each: exactly one
error, nothing stored or audited.

### 38.3 Combined run and rollback (disposable worktree, removed; Node 26.15.1)

Regenerated patch 2, then 3, 5, 6: format, lint, `git diff --check` pass; `npm audit` 0; shared
320 (also under `TZ=UTC`, `America/Los_Angeles`, `Pacific/Kiritimati`); server 952 passed,
0 skipped; real `sharp` 8; client 368; build pass (75 precache entries); Playwright 7.

Rollback: `git apply -R --check` then `git apply -R` for 6, 5, 3, 2 (no reset, clean or
force). Afterwards the status and the SHA-1 of all 280 files outside `node_modules` and `.git`
matched the pre-patch state exactly; only files the patches created were removed. Rollback
deletes no data: stored donations and photos are untouched (the routes simply disappear).

## 39. Final approval review findings (2026-12-22, review only; no code changed)

- **Regenerated patch 2 vs. original:** of its 6 file sections, 5 (`app.js`,
  `audit.constants.js`, `donation.service.js`, `audit.service.test.js`, `http-baseline.test.js`)
  are byte-identical; only `phase4-patch2.test.js` changed (§38). Original backed up outside the
  repo; new SHA-1 `3d62b1e5…`, old `6f9a899c…`.
- **No posting screen exists or is planned in any patch.** `DonationForm` (with `PhotoPicker`,
  `FoodPairSelector`, `PackagedLabelFields`) is imported by no route; patch 6 routes only
  `/donations/mine`. `SafetyCheckResult` is used only by its tests. So even after patches 2, 3, 5,
  6 and the `server.js` wiring, donors cannot post from the app. A posting-page route (a new
  patch) is required and needs owner approval; it must stay closed while no declaration version
  and no active rule exist (the form already fails closed on both). (Superseded: the owner
  approved a fail-closed Post food route on 2026-12-22, §40.2. It renders `DonationForm` with no
  `onSubmit`, so donors still cannot post.)
- **`server.js` wiring prerequisites (§20.3):** patch 5 (today `createStorage(config)` takes no
  namespace, so photos would share the certificate folder) (superseded: patch 5 adds the
  namespace and patch 7 wires `server.js`, §40–41); patch 2; `createSharpPhotoProcessor()`
  (installed); `USE_BY_CUTOFF` (exists); audit, rule lookup, pilot settings, authentication and
  logger are already created inside `createApp`, so nothing else must be passed. Cloudinary
  uploads and reads use `type: 'authenticated'` (private). Operational assumption, not enforced
  by config: MongoDB is a replica set (transactions); Atlas provides this.

## 40. Patches 2 and 5 applied; Post food route; UI fidelity; patch 7 (2026-12-22)

### 40.1 Status by item

| Item                                                                         | State                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patch 2 (donation routes in `app.js`, audit actions, CORS `Idempotency-Key`) | **Applied** and tested (owner approval 2026-12-22); upload-limit test now asserts `VALIDATION_ERROR` ×2 then exactly `RATE_LIMITED`                                                                                                                                                         |
| Patch 5 (storage namespaces)                                                 | **Applied** and tested; certificates keep the default `documents` namespace, donation photos use `donation-photos` (patch 7)                                                                                                                                                                |
| Donation routes in the real server                                           | **Mounted** by patch 7 (§41); every post still refused `DECLARATION_VERSION_INVALID`                                                                                                                                                                                                        |
| Patch 3 (client idempotency), patch 6 (My listings)                          | **Applied 2026-12-22** (§41)                                                                                                                                                                                                                                                                |
| Patch 7 `phase4-7-server-wiring.patch` (new)                                 | **Applied 2026-12-22** (§41): `createDonationDependencies(config)` (`donation-photos` store, `createSharpPhotoProcessor()`, `USE_BY_CUTOFF`) and the `server.js` call; 4 tests. Fixed 2026-12-22: it had CRLF line endings and a cp1252 `§` byte; now LF, UTF-8, `--whitespace=error` clean |
| Donor Post food page `/donations/new`                                        | **Applied** (owner approval 2026-12-22), **permanently fail-closed** (§40.2)                                                                                                                                                                                                                |
| Live pickup                                                                  | **Preview only** (`LivePickupPreview`, sample data, disabled actions, not routed)                                                                                                                                                                                                           |
| Posting                                                                      | **Closed**: empty declaration map, no active rule, no submit path                                                                                                                                                                                                                           |
| Declaration, C2–C4, D17, P1/C1, retention                                    | **Pending owner / legal / food-safety decisions**                                                                                                                                                                                                                                           |
| Node 22                                                                      | See §41.4                                                                                                                                                                                                                                                                                   |

### 40.2 Post food route (fail-closed)

`PostFoodPage` behind `RequireRole([DONOR])`, linked in the donor menu after Dashboard. It
reads `GET /food-safety-rules` (loading, error-with-retry states) and the declaration only from
the shared map (empty), and passes **no** `onSubmit`. `DonationForm` is now open only with an
approved declaration, an active rule **and** a submit path, and its `submit` returns before
validation while closed. Tests (`postFood.routing.test.jsx`, 9): donor direct URL (closed,
no `POST /donations`, axe clean), Enter in a field sends nothing, other roles "not available"
and never read rules, signed-out → sign in, menu for donors only, closed even with a rule and a
test declaration, retry, empty shared map, forced submit ignored (fails without the guard,
checked).

### 40.3 UI fidelity (references in `docs/`; history: added by the owner on 2026-12-20)

Compared by screenshots at 1280 px (and 390 px): Login (orbit, dots, floating chips, underline,
chain connectors, role icons, eye toggle, larger button); signed-in sidebar shell; Post food as
numbered cards with a review column and photo tiles; Live pickup preview. Deviations kept on
purpose: "Email" and no one-time code (ADR-0013), "(draft)" languages (ADR-0009), no
rule-free "safe for" time, checklist or voice input (ADR-0015), full item editor instead of
compact rows, menu shows only existing screens. The copy guard (D15) rejected a "Safe until"
label; the label was changed, not the test.

Motion: CSS only behind `motion-safe:` (staggered entrance, floating chips, form cards, photo
previews, input focus ring, route dash and marker pulse). Measured in Chrome: with reduced
motion the chain is fully visible at +50 ms and no chip animation runs.

## 41. Patches 3, 7 and 6 applied; engineering completion report (2026-12-22)

### 41.1 Applied patches

Owner approval 2026-12-22, "Patch 3 → Patch 7 → Patch 6", limited to the reviewed contents.
Each patch file's SHA-1 was checked against the reviewed version before applying.

| Order | Patch file (SHA-1, first 12)                           | Files                                                                                                  | Focused tests                        | Full suite after  |
| ----- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------ | ----------------- |
| 1     | `phase4-3-client-idempotency.patch` (`40f9a030168c`)   | `client/src/lib/api.js` (+ test); new `donationsApi.js` (+ test)                                       | 21 passed                            | client 390 passed |
| 2     | `phase4-7-server-wiring.patch` (`b77512fef8a4`)        | `server/src/server.js`; new `donationDependencies.js`; new `phase4-wiring.test.js`                     | 15 passed (wiring + patch 2 files)   | server 958 passed |
| 3     | `phase4-6-donor-listings-route.patch` (`16e6bb778f0e`) | `routes.jsx`, `navigation.js`, `en.js` (`nav.myDonations`); new `MyDonationsPage.jsx` (+ routing test) | 19 passed (with the Post food tests) | client 400 passed |

Rollback, in reverse order: `git apply -R` of patch 6, then 7, then 3. No data migration is involved.

### 41.2 Changes made in this sprint (besides the patches)

- **Fix (fail-closed):** `availablePairs` counted any array entry as a rule, so `[{}]` made one
  "rule" and `[null]` crashed the form. It now counts only entries whose `category` and
  `storage` are known shared values. Five new tests; four fail without the fix (checked).
- **Tests added:** My listings for a new donor (empty), a page past the end, a repeated `page`
  parameter (`PAGE_INVALID`), no internal fields in list items; expiry exactly at the use-by
  instant and not 1 ms before, never for a cancelled listing; status labels for listed,
  cancelled and expired listings.
- **Docs:** stale "not mounted" / "not applied" statements updated (§12, §18, §19.1, §22.3,
  §30.3, §33.2, §40.1, PHASE-5-PLAN), ADR-0015 owner decisions, PHASE-4 known
  limitation on duplicate listings.

### 41.3 Reviews with no change needed

- **Ownership:** `listMine` filters by the caller; `get`, `getPhoto` and `cancel` answer 404 to
  anyone but the owner (or an admin for reads); cancel is a conditional update in a transaction
  with its audit entry, 409 on a lost race. Responses use an allowlist (`donationToJSON`): no
  storage keys, fingerprints, idempotency keys or IPs.
- **Uploads:** the type comes from the file's bytes only (declared MIME type and file name are
  never read); 5 MiB, 1–4 photos, pixel limit, HEIC/SVG/GIF/WebP/PDF/HTML refused; `sharp`
  strips EXIF/GPS; storage failures clean up; Cloudinary uses the `authenticated` delivery type,
  so no public URL serves a donation photo.
- **Expiry:** off. Covered: repeat and concurrent runs, overlap, the expiry/cancel race, invalid
  times, refusal by the approved audit service (D17 pending).
- **Export / orphan photos:** not mounted; export is owner-only with no secrets; orphan
  detection is report-only. No deletion operation exists; none is added without a retention
  policy.
- **Translations:** Phase 4 text lives in English in `copy.js` by decision (§12; moved by Batch 7). New
  `en.js` keys (`nav.postFood`, `nav.myDonations`, login chips and placeholders) have no Hindi or
  Punjabi entry and fall back to English; no draft translation was written, because none is
  approved. Language switching checked in Chrome on My listings (menu switches; Phase 4 labels
  stay English).
- **Browser checks (Chrome, 1280 and 390 px):** My listings and Post food: no console errors,
  no horizontal overflow; tabbing through Post food pressing Enter on every control and calling
  `requestSubmit()` sent no `POST /donations`.

### 41.4 Verification

Node 22.24.0 (official win-x64 zip, SHA-256 checked against `SHASUMS256.txt`, run from a
scratch folder; nothing installed system-wide) and Node 26.15.1, Windows, one worker.

| Check                            | Node 22.24.0               | Node 26.15.1 |
| -------------------------------- | -------------------------- | ------------ |
| Format, lint, `git diff --check` | pass                       | pass         |
| Shared                           | 320 passed                 | 320 passed   |
| Server                           | 964 passed                 | 964 passed   |
| Real `sharp` (2 files)           | 10 passed                  | 10 passed    |
| Client                           | 400 passed                 | 400 passed   |
| Build                            | pass (77 precache entries) | pass (77)    |
| Playwright                       | 7 passed                   | 7 passed     |
| `npm audit` / `--omit=dev`       | 0 vulnerabilities (both)   |              |

The first combined run was stopped by the system for low memory during the Node 22 client
suite; the client suite, build and Playwright were rerun separately and passed. The Node 22
server run (964) is the final code; Node 26 was rerun at the freeze and also gives 964.
CI (ubuntu, Node 22) has not run this branch.

### 41.5 Requirement checklist

| Requirement                                 | Implementation                                          | Tests                                                      | Gap                                              |
| ------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------ |
| Rule administration (D16)                   | `foodSafety.service.js`, `.routes.js`, `RuleAdminPanel` | `foodSafetyRules.test.js`, `ruleAdminPanel.test.jsx`       | No rule is active (owner / food-safety decision) |
| Fail-closed safety check                    | `checkDonationSafety`, `availablePairs`                 | `donations.test.js` exact refusals; `postFood.routing`     | —                                                |
| Declaration check                           | `DECLARATION_VERSIONS` (empty), service check           | `phase4-patch2`, `phase4-wiring`                           | Wording not approved (legal)                     |
| Q12 use-by cut-off                          | `USE_BY_CUTOFF` (`start_of_day` IST)                    | `donations-safety.test.js` (18 boundary tests)             | —                                                |
| Create donation (multipart, idempotent)     | `donation.service.js` `create`, `donation.routes.js`    | `donations.test.js`, `phase4-adversarial.test.js`          | Unreachable until declaration + rule exist       |
| Photo checks, re-encoding, metadata removal | `photoValidation.js`, `sharpPhotoProcessor.js`          | `donations.domain`, `photoProcessor*`, `realPhotos`        | Real phone photos; Cloudinary live test          |
| Private photo storage                       | `storage.js` namespace, `authenticated` type            | `storage.test.js`, `phase4-wiring`                         | Cloudinary live test                             |
| Server wiring                               | `server.js`, `donationDependencies.js` (patch 7)        | `phase4-wiring.test.js`                                    | —                                                |
| My listings, read, cancel (owner only)      | service `listMine/get/cancel`; `MyDonationsPage`        | `donations.test.js`, `myDonations.routing`, `donationList` | —                                                |
| Client idempotency key                      | `donationsApi.js`, `api.js` headers (patch 3)           | `donationsApi.test.js`, `api.test.js`                      | Not called (Post food submit not connected)      |
| Post food page                              | `PostFoodPage.jsx`, `DonationForm.jsx`                  | `postFood.routing.test.jsx` (14)                           | Submit intentionally absent                      |
| Expiry                                      | `expireOne.js`, `expiryRunner.js`                       | `expiryRunner.test.js`, `donations.test.js`                | Not scheduled: D17                               |
| Donor export                                | service `exportMine`                                    | `donations.test.js`                                        | Not mounted; retention policy                    |
| Orphan-photo report                         | `orphanPhotos.js` (report only)                         | `donations.test.js`                                        | No deletion; retention policy                    |
| Copy: no safety claims (D15)                | `copy.js`, disclaimer                                   | `copy.test.js`                                             | —                                                |
| Hindi / Punjabi                             | English fallback                                        | `i18n.test.js` (no unknown keys)                           | Approved translations                            |

### 41.6 Operational checklist (pilot / production; nothing here was configured)

- [ ] MongoDB replica set (transactions) in the target environment.
- [ ] Cloudinary account; private `annmitra/donation-photos` folder; live upload/read/delete test.
- [ ] Production credentials in the secret store (never in the repository).
- [ ] Backups and a tested restore.
- [ ] Monitoring and alerts for `donation_photo_processing_failed`, `donation_photo_cleanup_failed`, `donation_commit_unknown`.
- [ ] Orphan-photo cleanup policy and retention periods (owner).
- [ ] Donor data export route (after retention decision).
- [ ] Legal approval of the declaration; food-safety approval of C2–C4.
- [ ] D17 decision; only then schedule expiry.
- [ ] Real-device photo testing (Android and iPhone, JPEG; HEIC is refused by design).
- [ ] CI run on ubuntu / Node 22 for this branch.
- [ ] Deployment and rollback plan (rollback of patches 6 → 7 → 3 is `git apply -R`; no migrations).

## 42. Donation upload hardening (committed 2026-12-23)

Committed as `1c70ed8` ("Harden donation photo upload handling"), parent `9ebce57`, on
`phase-4`; not pushed. This is engineering hardening of `POST /donations` only: no acceptance
criterion (PHASE-4 §12) changes, and no owner, legal or food-safety decision is made or implied.

**Why.** One API process can hold up to 4 × 5 MiB of uploaded photos per post in memory, and
`sharp` decodes in Node's thread pool. Nothing limited how many posts were in progress at once
across all donors, and a stalled upload could hold its memory until the server's 300 s
`requestTimeout`.

**What was added** (`photoSlots.js`, `donation.routes.js`, `donation.service.js`,
`donationDependencies.js`, `app.js`, `server.js`):

| Mechanism                          | Behaviour                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admission (`admitPost`)            | At most 6 posts per process in progress, from admission until the response is over and the post's work has ended. A further post, one arriving during shutdown, or one whose client has already disconnected gets 503 `STORAGE_UNAVAILABLE` before multer reads its body. Each place is freed exactly once.                      |
| Processing slot (`photoSlots.run`) | Photos are decoded one post at a time across all donors. A post that waits more than 15 s, or is still waiting at shutdown, gets 503 `STORAGE_UNAVAILABLE` and nothing is stored.                                                                                                                                                |
| Shutdown                           | `server.js` closes the limits on SIGTERM/SIGINT before `closeGracefully`; a post already processing or storing stops at its next photo, removes what it stored, and gets 503.                                                                                                                                                    |
| Upload deadline (`uploadDeadline`) | The body must arrive within 120 s of admission (`UPLOAD_DEADLINE_MS`). Otherwise the post gets 400 `UPLOAD_TIMEOUT` with `Connection: close`, its body is unpiped from multer and its connection closed, and the timeout is logged as `donation_upload_timeout`. Only this route; the server-wide `requestTimeout` is unchanged. |
| Client message                     | `copy.js` maps `UPLOAD_TIMEOUT` to "Your photos took too long to upload. Please check your internet connection and try again." Not visible yet: Post food has no submit path.                                                                                                                                                    |

PHASE-4 §6 (posting order, admission and upload deadline) documents the route behaviour.

**Tests added.** Unit: `tests/unit/photoSlots.test.js`. Integration, in the process-wide photo
limits block of `donations.test.js`: refusal before the body is read; one release of the place
after success, processing failure, multer rejection, client abort, disconnect before admission,
queue timeout and shutdown; the upload deadline, including a late body, a slow but complete
upload and an unrelated request; and a retry with the same `Idempotency-Key` after a timeout
(201, one donation, one stored photo, one audit entry). Wiring: `phase4-wiring.test.js` checks
that `createApp` passes its logger to the donation router and that a real timeout logs exactly
one warning.

**Verification at `1c70ed8`** (2026-12-23; Windows, Node 26.15.1; local only): `npm run check`
passed; shared 320, server 1006, real `sharp` 10 and Playwright 7 passed; the production build
passed; `npm audit` and `npm audit --omit=dev` reported 0 vulnerabilities; `git diff --check`
was clean and no focused or skipped tests were found. The client suite passed 402 of 402 within
`npm run check` but failed 3 of 402 in the standalone run, all 5 s timeouts in the intermittent
set described in the release-readiness report §14.1; they also occur without this change and
are not fixed by it. Not run: Node 22 and CI on ubuntu, live Cloudinary, real devices.

**Rollback.** `git revert 1c70ed8`; no data migration is involved.

**Open choice (owner).** The 120 s deadline needs a sustained upload of about 1.4 Mbit/s for
four 5 MB photos, so donors on weak connections may time out. Resizing photos in the browser
before upload would reduce this; it is not planned.

## 43. PR #2 review fixes and merge (2026-12-23)

The final code review of PR #2 (`phase-4` → `main`) reported three findings. Two were fixed and
one is open, awaiting an owner decision. No acceptance criterion (PHASE-4 §12) changes, and no
owner, legal or food-safety decision is made or implied.

| Commit    | Change                                                                                                                                                                                                                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `33148d2` | **Countdown timing (review finding 1, high).** On My listings the countdown paired each new `serverTime` with the time the card first appeared, so after a reload, or for cached data, it could show more time left than there was. `fetchMyDonations` now returns `receivedAt` with each response, and `DonationList` passes it to every card (PHASE-4 §6). |
| `33148d2` | **Listing size (review finding 3, medium).** multer's 16 KiB `fieldSize` refused valid large listings with a bare `VALIDATION_ERROR`. The limit is now `DONATION_LIMITS.dataMaxBytes` (40 KiB), computed from the schema's largest valid listing, and an oversized `data` part gets `DATA_TOO_LARGE` on `data` (PHASE-4 §6).                                 |
| `192b1d6` | **Client test workers.** `client/vite.config.js` sets `maxWorkers: 2` to reduce the memory pressure behind the intermittent client timeouts (release-readiness report §14.1, §15).                                                                                                                                                                           |

**Tests added** (all failed before the fix): `donationsApi.test.js` (each load gets its own
`receivedAt`), `donationList.test.jsx` (cached data never shows extra time),
`myDonations.routing.test.jsx` (correct countdown after a reload); `donations-schemas.test.js`
(largest valid listing fits in ASCII, Devanagari and escaped text; limit is the computed maximum
rounded up; one character over any maximum is refused); `donations.test.js` (a 20-item Hindi
listing over 16 KiB is accepted, a `data` part over the limit gets `DATA_TOO_LARGE` and stores
nothing, a part exactly at the limit is read).

**Open: review finding 2 (medium, security).** One donor can hold all 6 posting places for up to
120 s (PHASE-4 §14). A per-user cap on posts in progress, a minimum upload rate or a shorter
deadline was considered and deliberately not implemented; this needs an owner decision **before
any pilot**. The 120 s deadline and its assumption (§42) are unchanged.

**Verification at `192b1d6`** (2026-12-23; Windows, Node 26.15.1; local): `npm run check`
passed (Prettier, ESLint, shared 325, server 1009, client 406, build). Before the commit, at the
same content: real `sharp` 10 and Playwright 7 passed. Standalone client runs with
`maxWorkers: 2`: 405 of 406 (one 5 s timeout) and 406 of 406. GitHub CI on `192b1d6`: "Format,
lint, test, build" and "End-to-end (Playwright)" both succeeded.

**Merge.** PR #2 was merged into `main` on 2026-12-23 as `52ec360` (parents `7d33f69` and
`192b1d6`; its tree is identical to `192b1d6`'s). Merging enables nothing: every post is still
refused until a declaration version and a rule are approved.

**Rollback.** `git revert 192b1d6` and `git revert 33148d2`; no data migration is involved.

## 44. Finding 2 mitigation: per-donor posting limit (2026-12-23)

Owner decisions for PR #2 review finding 2 (one donor could hold all 6 posting places): at most
**2 posts in progress per donor**, refused with **429 `RATE_LIMITED`**, as a fixed default in
`PHOTO_SLOT_LIMITS` (no environment variable). The overall limit of 6 and the 120 s upload
deadline are unchanged. Finding 2 is **mitigated, not resolved**: several accounts can still fill
the places (PHASE-4 §14). No food-safety, legal or declaration decision is made or implied, and
posting stays refused.

**What changed.**

| File                                              | Change                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/src/modules/donations/photoSlots.js`      | `maxPendingPerUser` (default 2, validated) and a per-donor `Map`. `tryEnter(userId)` requires the donor's id, then checks shutdown, the overall limit and the donor's limit in that order, in one synchronous step, and counts both only if all pass. `leave()` frees both once and drops a donor with none left. New reason `too_many_posts_for_user`; `pendingByUser()` snapshot for tests. |
| `server/src/modules/donations/donation.routes.js` | `admitPost(photoSlots, logger)` passes `req.auth.userId`; a missing id makes `tryEnter` throw, so the post fails as a server error and is never admitted uncounted. The per-donor refusal is 429 `RATE_LIMITED`, logged as `donation_upload_per_user_limit` with no user or request details; shutdown and a full server stay 503 `STORAGE_UNAVAILABLE`.                                       |

No database model, index or migration is involved: the counts live in the API process's memory,
like the overall limit (one API instance, ARCHITECTURE.md). Atomicity comes from the check and
both updates running in one synchronous step of Node's single thread.

**Tests.** Unit (`photoSlots.test.js`, +11): defaults; invalid `maxPendingPerUser`; a third post
from one donor refused while others are admitted; three donors needed to fill six; check order
(shutdown, overall, donor); `leave` frees both counts once and drops empty entries; a missing or
invalid donor id is refused and counts nothing. Integration (`donations.test.js`, +7): a third
post gets 429 before its body is read, nothing is stored, one log entry without user details, and
another donor still posts; five posts from one donor at once admit exactly 2; the overall 503
still applies when three donors hold two each; the donor's place is freed after success,
processing failure, multer rejection, abort and upload timeout; a retry with the same
`Idempotency-Key` is refused at the cap and replayed once free; shutdown gives 503, not 429; a
post without an authenticated donor fails and is never counted. Wiring (`phase4-wiring.test.js`,
+1): the default limit and the logger reach the route through `createApp`. Existing tests now pass
a donor id to `tryEnter`. Mutation checks: removing the per-donor check fails 6 of the new tests;
a `leave` that never frees the donor's count fails 12.

**Verification** (2026-12-23; Windows, Node 26.15.1; local): `npm run check` passed: Prettier,
ESLint, shared 325, server 1028 (was 1009), client 406, build. CI has not run on this change.
The follow-up commit `a73e348` added `Retry-After: 120` to the per-donor 429 (PHASE-4 §6) and
one test, so server 1029; that commit was verified with the same `npm run check`.

**Rollback.** Revert the commit; no data migration is involved.

## 45. Eligibility checked before admission (2026-12-24)

Read-only review of upload risks found that, with posting closed, any verified donor could still
hold upload places: admission and the upload came before the checks that refuse every post, so
three accounts could keep all 6 places full. Owner decisions: refuse such posts before admission;
reuse the existing 400 `DECLARATION_VERSION_INVALID` (no new error); keep replay of a completed
listing after posting closes for an eligible donor whose key and fingerprint match; an ineligible
donor cannot replay; accept the resulting order of responses (403 before 503, the declaration
error before body and schema checks while closed, a database failure as 500 before the upload).
Posting stays closed; the limits (2 per donor, 6 overall, 120 s) are unchanged.

**What changed.**

| File                                               | Change                                                                                                                                                                                                                                                         |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/src/modules/donations/donation.service.js` | New `assertCanPost({ userId, idempotencyKey })`: `assertEligible` (the rule `create` uses), then, only while no declaration version is current, `Donation.exists({ donor, idempotencyKey })`; without such a listing it throws the existing declaration error. |
| `server/src/modules/donations/donation.routes.js`  | One async step after the `Idempotency-Key` check and before `admitPost`, calling `assertCanPost`.                                                                                                                                                              |

`create` is unchanged: it still re-checks eligibility after the body, then compares fingerprints
(replay or 409), then validates; the unique index still settles same-key races. Extra queries
before admission: the user by `_id`, the organisation for donors linked to one, and, only while
posting is closed and a key is sent, one lookup on the `(donor, idempotencyKey)` unique index.
Whether posting is open is fixed for the process (the declaration map is a code constant), so the
check cannot race with it. No model, index or migration change.

**Tests.** `donations.test.js` (+7), five of them with every place held by other donors, so a post that
reached admission would get 503: with posting closed, no key and an unused key (also another
donor's key) get the declaration error before the body is sent in full; after posting closes, an
eligible donor's same retry replays (200, same listing), a changed one gets 409 and a new key the
declaration error, and the retry of an existing listing is still admitted; a donor whose
organisation is not verified gets 403 when every place is taken; an unverified or suspended donor
cannot replay; eligibility is re-checked after the body; a database failure gives 500 with no
place taken. Three existing tests went through the real app (posting closed) to the upload:
`phase4-wiring.test.js`'s timeout and per-donor tests now store a listing for the key first, so
they still reach admission, and expect that one listing; `phase4-patch2.test.js`'s "Best Before
only" row now gets the declaration error before the body is read (the Use-by rule is still tested
with posting open in `donations.test.js`). Mutation check: running the step after admission fails
5 of the 7 new tests.

**Verification** (2026-12-24; Windows, Node 26.15.1; local): Prettier and ESLint passed; shared
325; server 1036 (was 1029); client 406; build passed. A single `npm run check` run was stopped
for low memory during the server tests, so its steps were run one at a time; the first client run
had one routing test time out waiting for the sign-in page (6/6 when re-run alone; the full client
suite then passed, 406). CI has not run on this change.

**Rollback.** Revert the commit; no data migration is involved.

## 46. PR #3 merge and post-merge verification (2026-12-24)

PR #3 (`phase-4-hardening` → `main`) was merged as `688c84e`, with the five commits of §43–§45:
`71761e9` (PR #2 verification records), `ee23d34` (2-per-donor limit, §44), `a73e348`
(`Retry-After: 120`), `17c710d` (eligibility before admission, §45) and `12d86ac` (release-report
wording). The merge's tree is identical to `12d86ac`. GitHub CI passed on PR #3 (run 51527004474,
at `12d86ac`) and on the push to `main` (run 51528426180, at `688c84e`), so the "CI has not run"
notes in §44 and §45 are superseded.

| Check at `688c84e` (local: Windows, Node 26.15.1) | Result    |
| ------------------------------------------------- | --------- |
| `npm run check`: Prettier, ESLint                 | passed    |
| Shared tests                                      | 325/325   |
| Server tests                                      | 1036/1036 |
| Client tests                                      | 406/406   |
| Production build                                  | passed    |
| Total                                             | 1767/1767 |

Nothing changes in scope or approvals: posting stays refused (no declaration version), Finding 2
stays mitigated, not resolved, and every item listed as pending in §43–§45 remains pending.

## 47. D17 approved (Option A): implementation plan (2026-12-24)

**Owner decision (2026-12-24).** ADR-0015 D17 (§8 item 8) is approved as Option A of §7.1:
`buildAuditEntry` may accept `ip: 'system'` with no actor for exactly `admin.seeded` (unchanged),
`donation.expired` and `food_safety_rule.created`. Every other action keeps requiring a valid
IPv4 or IPv6 client address; no "system" user or loopback IP (option D stays rejected). Owner
clarification (2026-12-24): an entry with `ip: 'system'` must have no actor, for all three
actions; one that supplies an actor is rejected.

**Status (2026-12-25): steps 1 and 2 implemented; step 3 not done.** Step 1 (§47.1) is built as
planned: `AUDIT_ACTIONS.DONATION_EXPIRED` and the frozen `AUDIT_SYSTEM_IP_ACTIONS` in
`audit.constants.js`; in `buildAuditEntry`, `'system'` for exactly the three actions, and
`SYSTEM_ACTOR_NOT_ALLOWED` (field `actor`) when such an entry has an actor, checked after the IP,
in the precedence of §47.1; `expireOne` uses `AUDIT_ACTIONS.DONATION_EXPIRED` and
`AUDIT_SYSTEM_IP`, and its `DONATION_EXPIRED_ACTION` alias is removed. Tests:
`audit.service.test.js` (the `'system'` block, and the former line-69 test, which now uses a
real IP) and `donations.test.js` (the former line-1061 test now expects success). All of step 2's
real-audit tests are added: single expiry, rollback and refusal of an entry with an actor, then
(2026-12-25, `d59e6fa`) two concurrent calls and the race with a donor cancel. **Expiry is still
not wired or scheduled:** no sweeper exists and nothing calls `expireOne`. No seed script exists.
Nothing else is to be enabled until each step is separately approved. Posting stays refused (no
declaration version), so no listing can come due in production.

### 47.1 Step 1: the allowlist (Phase 1 audit change; implemented 2026-12-24)

- `audit.constants.js`: add `DONATION_EXPIRED: 'donation.expired'`, and export
  `AUDIT_SYSTEM_IP_ACTIONS`, a frozen array (`Object.freeze([...])`) of exactly the three actions
  `ADMIN_SEEDED`, `DONATION_EXPIRED` and `FOOD_SAFETY_RULE_CREATED`, as the single source of the
  allowlist. A frozen array cannot be changed; a frozen `Set` could (its `add` still works).
- `audit.service.js:78`: replace `action === AUDIT_ACTIONS.ADMIN_SEEDED` with
  `AUDIT_SYSTEM_IP_ACTIONS.includes(action)`. Order and other checks unchanged: unknown action and
  entity, entity id, the `unknown_login` sentinel, actor, then IP.
- Actor absence (owner clarification, 2026-12-24): when `ip === AUDIT_SYSTEM_IP` and the action is
  allowlisted, an actor must be absent (`undefined` or `null`, as the actor check already treats
  them); otherwise `buildAuditEntry` throws `InvalidAuditEntryError` with a new code, proposed
  `SYSTEM_ACTOR_NOT_ALLOWED` on field `actor`. This is the only behaviour change beyond the
  allowlist: today an actor is accepted with `'system'` for `admin.seeded`, and the seed script
  (`seedAdmin.js:172-178`) already sets none. Entries with a real client IP are unchanged: an
  actor stays optional, and an admin creating a rule through the API keeps its actor and request
  IP.
- Error precedence: the earlier checks keep their order and codes (a malformed actor is still
  `INVALID_ACTOR`, before any IP check). The IP step then decides, in this order:
  1. `ip` not a string: `INVALID_IP` (unchanged).
  2. `ip === 'system'` and the action not in `AUDIT_SYSTEM_IP_ACTIONS`: `INVALID_IP`, whether or
     not an actor is supplied (unchanged).
  3. `ip === 'system'`, the action allowlisted and an actor supplied: `SYSTEM_ACTOR_NOT_ALLOWED`
     (new).
  4. `ip === 'system'`, the action allowlisted and no actor: accepted.
  5. Any other `ip`: `INVALID_IP` unless it is a valid IPv4 or IPv6 address; the actor stays
     optional (unchanged).
- `expireOne.js`: use `AUDIT_ACTIONS.DONATION_EXPIRED` instead of its local
  `DONATION_EXPIRED_ACTION`, and keep that export as an alias only if a test needs it.
- Tests (`server/tests/integration/audit.service.test.js`, the existing `ip 'system'` block):
  - accepted for each of the three actions, stored with `ip: 'system'` and no actor. The shared
    `entry()` helper (`audit.service.test.js:37-45`) sets an actor by default, so the existing
    "is accepted for admin.seeded" test (`:155`) must be updated to pass `actor: undefined`, and
    the new acceptance tests must do the same;
  - rejected for each of the three actions when `ip: 'system'` comes with an actor (a valid
    ObjectId), with the new code and nothing stored; `recordAudit` writes nothing;
  - refused with `INVALID_IP` for **every other** value of `AUDIT_ACTIONS`: the existing `it.each`
    (`audit.service.test.js:160`) excludes only `ADMIN_SEEDED`, so its filter changes to exclude
    all of `AUDIT_SYSTEM_IP_ACTIONS`; it then still covers every other action, including any added
    later;
  - the allowlist equals exactly the three actions (a test fails if one is added or removed);
  - empty, malformed or non-string IPs still refused for all actions, including the three;
  - with a real client IP, each of the three actions is still accepted with or without an actor;
  - `donation.expired` with a real IP accepted; `food_safety_rule.created` through the admin API
    still records the request IP (`server/tests/integration/foodSafetyRules.test.js`, unchanged).
- `donations.test.js:1061` ("is refused by the approved Phase 1 audit service") flips to
  asserting success, one audit entry and the listing `expired`. The test at
  `phase4-patch2.test.js:202` keeps asserting (lines 208–215) that `donation.cancelled` with
  `ip: 'system'` is refused.

### 47.2 Step 2: `expireOne` with the real audit service (complete 2026-12-25)

Already built (`expireOne.js`): inside one transaction, a conditional `findOneAndUpdate`
(`status: 'listed', safeUntil ≤ at`) sets `expired` and `expiredAt`, then `recordAudit` writes
`donation.expired` with before and after status. Tests to add, with the real audit service:

- expires once and writes exactly one `donation.expired` entry (`ip: 'system'`, no actor);
- an audit failure aborts the transaction: the listing stays `listed`, no entry;
- two concurrent calls for one listing: one `true`, one `false`, one status change, one entry;
- expiry and donor cancel at the same moment: exactly one wins (both require `listed`); if expiry
  wins, cancel gets 409 `DONATION_STATE_CONFLICT`; the trail has one matching entry.

### 47.3 Step 3: the sweeper (not to be enabled without approval)

- New `server/src/jobs/sweeper.js`: `createSweeper({ runner, logger, intervalMs = 30_000 })` with
  `start()` and `stop()`, around the existing `createExpiryRunner` (`findDue` =
  `donations.findDueForExpiry`, `expireOne` = `createExpireOne({ audit: recordAudit })`). One run
  per tick; the runner already refuses overlapping runs in one process and isolates failures.
- `stop()` clears the timer and resolves after the run in progress finishes, so the database is
  never closed under a transaction.
- `server.js`: start after the database connects; never from `createApp`, so tests stay
  deterministic. In shutdown, stop the sweeper before `closeGracefully` disconnects the database.
  Whether it starts by default, behind a setting, or not at all until posting opens is an owner
  decision (47.5).
- **Restart recovery:** nothing is kept in memory between runs. The first run after start queries
  `status: 'listed', safeUntil ≤ now` (oldest first, batches of `batchLimit`), so listings that
  came due while the server was down expire then, in order; later ticks drain the rest.
- **Starvation:** a listing whose expiry keeps failing stays first in "oldest first". Either skip
  ids that failed in the last run, or log a warning when a whole batch fails, so new due listings
  are not blocked behind persistent failures.
- Tests (`server/tests/unit/sweeper.test.js`, fake timers; one integration test with the real
  database): runs on each interval and not before; no overlap when a run is slow; leftovers past
  `batchLimit` handled next tick; `stop()` waits for the run in progress and no run starts after
  it; not started by `createApp`; started and stopped by `server.js` in that order; a database
  error is logged (counts and error names only) and the next tick retries; restart with listings
  already due expires them on the first run; persistent failures do not block newer listings.

### 47.4 Idempotency, concurrency and deployment

- Each listing expires at most once, with exactly one audit entry: the update is conditional on
  `listed` and in the same transaction as the entry. A second sweeper, a retry or a crash between
  runs can only find nothing to do. Correct with several API processes or instances, which would
  only duplicate queries (each run's skipped count shows it).
- Assumptions: one API instance (ARCHITECTURE.md §9: "Production runs one API instance");
  MongoDB is a replica set (transactions need it, as for posting); the server clock is correct,
  since `safeUntil` is compared with `now()` on the server.
- Multi-instance risks: duplicated load, not duplicated expiry. A leader lock or a single job
  process would be needed only for cost, and is out of scope.
- Expiry delay: up to one interval (30 s) plus batch time. Any reader that offers listings to
  others (Phase 5) must also treat `safeUntil ≤ now` as unavailable, so a stopped or slow sweeper
  can never expose food past its safe time.

### 47.5 Still unresolved (not decided by D17)

1. Whether and when the sweeper runs in production (posting is closed, so nothing can come due).
2. Read-time handling of `safeUntil ≤ now` for listings shown to others (required before Phase 5).
3. Retention of expired and cancelled listings and their photos.
4. The seed script for `food_safety_rule.created`: allowed by D17, still not built; rules stay
   created through the admin API.
5. Every other ADR-0015 §8 item (declaration, C2–C4 rules, D16, pilot blockers) is unchanged.

**Files likely to change**, in order: `server/src/modules/audit/audit.constants.js`,
`server/src/modules/audit/audit.service.js`, `server/src/modules/donations/expireOne.js`,
`server/tests/integration/audit.service.test.js`, `server/tests/integration/donations.test.js`; then
`server/src/jobs/sweeper.js` (new), `server/src/server.js`, possibly
`server/src/modules/donations/expiryRunner.js`, `server/tests/unit/sweeper.test.js` (new),
`server/tests/unit/expiryRunner.test.js`; then PHASE-4 §6–§7, this plan and the release-readiness
report. No model, index or migration change.

## 48. Q13: donor declaration `2026-12-v1` (college project, 2026-12-25)

**Owner decision (2026-12-25).** For this college-level academic project the owner set the donor
declaration text as version `2026-12-v1` (ADR-0015 D9, §8 item 5). It is **not** legal approval,
qualified Indian food-law review or FSSAI certification, and AnnMitra claims no FSSAI compliance
for it; Q13, Q17 and Q19 stay open for any real pilot.

**Implemented:**

- `shared/src/donations/declarations.js`: `2026-12-v1` with the exact text, in the frozen map; its
  SHA-256 is pinned in `shared/tests/unit/donations-domain.test.js`.
- The listing already stores the accepted version and time (`declaration.version`, `acceptedAt`),
  and `DonationForm` already shows the complete text before the acceptance checkbox: no model or
  form change.
- `assertCanPost` (`donation.service.js`) keeps posting closed before admission. With no current
  declaration version it refuses with `DECLARATION_VERSION_INVALID` on `declaration.version`, as
  before. With a declaration but no active food-safety rule it now refuses with
  `SAFETY_RULE_MISSING` on `items` (the body is unread, so no item is named), so a new post still
  takes no upload place and nothing is read, decoded or stored. Active rules are read only when a
  declaration version exists. A retry of one of the donor's existing listings still goes on, as in
  §45. Without this, adding a declaration would have let every eligible post be admitted and read
  before the rule check refused it, reopening Finding 2 while posting is closed.

**Tests:** the pinned hash and the real map (shared); with the real map, `2026-12-v1` accepted and
stored, and missing, empty, unknown, fixture, non-string, unaccepted and absent declarations
refused with their exact codes; with no active rule, refusal before admission with the body
unread, every place left free, replay of an existing listing and 409 for a changed one; with an
active rule, the normal posting path (`donations.test.js`, `phase4-patch2`, `phase4-wiring`); the
full text before the checkbox on Post food (`postFood.routing.test.jsx`).

**Still closed:** no food-safety rule is active, Post food has no submit path, and no expiry
schedule or sweeper exists. Both server gates stay enforced: a current declaration version and an
active, cited rule.

## 49. Batch 8 completion: D8 voice input, Phase 4 Playwright, i18n (2026-12-26)

Nothing in this batch enables posting,
activates a rule, builds the expiry sweeper or changes D17.

### 49.1 D8 voice input

- `client/src/features/donations/useVoiceInput.js`: support detection (`SpeechRecognition` or
  `webkitSpeechRecognition`), one session at a time across the form, stop (keep the words) and
  cancel (discard, ignore late events), clean-up on unmount, error mapping (permission,
  microphone, no speech, network, language, unexpected end). Recognition language follows the
  app locale: `en` → `en-IN`, `hi` → `hi-IN`, `pa` → `pa-IN`.
- `VoiceInputButton.jsx`: Speak, Stop and Cancel, with announced status; dictated words are
  appended to what is typed, never replacing it. Rendered only where the API exists; otherwise a
  "type instead" note. The privacy notice says the browser may send speech to its provider.
- Review findings fixed: the button names did not contain their visible words (WCAG 2.5.3,
  Medium), and keyboard focus was lost when Speak and Stop swapped (Medium).
- Tests: `voiceInput.test.jsx` (32, mocked Web Speech API, no microphone), including Post staying
  disabled with dictated text.

### 49.2 Phase 4 Playwright (`client/e2e/phase4.spec.js`)

The E2E stack (`client/e2e/stack.mjs`) now passes `createDonationDependencies(config)`, as
`server.js` does; it seeds no rule. Four serial tests in a real browser against the real API:

1. The admin opens Food-safety rules and saves a rule; it is shown Inactive, and its citation is
   marked non-binding, so it cannot be activated (test data in the in-memory database only).
2. A donor registers and confirms the email.
3. The donor opens Post food: the "no active rule" notice shows, Post is disabled, a forced
   submit sends nothing, and no `POST /api/v1/donations` request is made. Voice input is offered
   only if the browser has Web Speech (headless Chromium: the "not available" note).
4. My listings shows the API's empty list; navigation works; a donor gets no admin page.

Real dictation cannot be exercised headlessly; that stays a manual check.

### 49.3 i18n catalogue

All Phase 4 copy, including strings that were inline in components, is in `en.js` under
`donations`, worded as before. `copy.js` exports the same names as live views; pages call
`useTranslation()` so a language change re-renders them. `DISCLAIMER` and `REQUEST_FAILED`
became `LABELS.disclaimer` and `LABELS.requestFailed`. Hindi and Punjabi get no Phase 4 strings:
the copy is food-safety and declaration wording, which is not machine-translated (ADR-0009).
`LivePickupPreview` (Phase 5 preview) was not moved. Tests: `copyCatalogue.test.jsx` (6).

### 49.4 Verification (local, 2026-12-26)

| Check                          | Node 22.24.0     | Node 26.15.1     |
| ------------------------------ | ---------------- | ---------------- |
| Prettier, ESLint               | pass             | pass             |
| shared / server / client tests | 336 / 1092 / 552 | 336 / 1092 / 552 |
| real `sharp`                   | 8 passed         | 8 passed         |
| client build                   | pass             | pass             |
| Playwright                     | 11 passed        | 11 passed        |
| `npm audit`, `--omit=dev`      | —                | 0 and 0          |

Node 22.24.0 is the official zip, checked against `SHASUMS256.txt`. CI has not run on this work.

### 49.5 Still open

- Engineering: the expiry sweeper (§47.3; needs owner approval, a schedule, and tests of the
  interval, overlap and shutdown); connecting Post food's submit (owner decision); reviewed Hindi
  and Punjabi Phase 4 copy. (Criterion 9 was closed by owner review on 2026-12-26, §16.)
- External, never exercised: Cloudinary against a real account, real phone photos, dictation on
  real browsers and devices (Chrome desktop, Android), Atlas and SMTP in production.

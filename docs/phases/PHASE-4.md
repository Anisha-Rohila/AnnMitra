# Phase 4: Food safety rules, donations, photos, declaration, voice input, timer, auto-expiry

Status: **Proposed (2026-12-21), revision 4; approved as documentation only 2026-12-21 (ADR-0015
§8 item 1; not legal approval or launch authorisation). Engineering
implementation is on `main`, merged from branch `phase-4` (see PHASE-4-PLAN §40–§42 and the
release-readiness report); it is not authorised for pilot or production use.** Scope:
ARCHITECTURE §13 row 4, REQUIREMENTS §5, ARCHITECTURE §6–§8. Decisions and the FSSAI research:
[ADR-0015](../decisions/0015-phase-4-food-safety-and-donations.md) (proposed, revision 4), which
is authoritative where the two differ. All items in ADR-0015 §8, except items 1, 5, 6, 7 and 8,
remain **owner approval pending**; its recommendations (reject P1, withdraw C1, hold C2–C4 inactive
and unseeded, all pilot blockers) are proposals only. D16 rule administration (item 7) was approved
2026-12-21.
Approving this document is documentation approval, not legal approval or launch authorisation.
After revision 4, the owner approved the Use-by cut-off `start_of_day` (2026-12-22, ADR-0015 §8
item 6), and D17 Option A (2026-12-24, ADR-0015 §8 item 8): `ip: 'system'`, with no actor, for
exactly `admin.seeded`, `donation.expired` and `food_safety_rule.created`. The audit rule is
implemented (PHASE-4-PLAN §47.1); expiry is still not wired or scheduled, and no sweeper or seed
script exists (PHASE-4-PLAN §47). For this college-level academic project the owner set the donor
declaration `2026-12-v1` (Q13, 2026-12-25, ADR-0015 §8 item 5, D9): not legal approval or FSSAI
certification. Both posting gates stay enforced: a current declaration version and an active,
cited rule. No rule is active, so posting stays closed (PHASE-4-PLAN §48). Build order and
file-level plan: [PHASE-4-PLAN.md](PHASE-4-PLAN.md).

---

## 1. Scope

**Built:**

- `FoodSafetyRule`: admin-managed, cited, versioned rules (category × storage → basis and limit),
  with an admin screen. Rules are created inactive and activated separately, only with a binding
  citation and an approval reference (ADR-0015 D16). No rule is seeded until the owner approves it
  individually (ADR-0015 §5.2), and a seeded or approved rule is still inactive. Every pair without
  an active rule fails closed.
- A pure, fail-closed safety validator shared by the client (guidance) and the server (decision).
- Donations: posting with items, allergens, ingredient flags, diet, storage, prepared time,
  donor-declared use-by time (`safeUntil`), packaged-item label data, pickup window, location and address, 1–4 photos and the safety declaration; "my
  donations"; detail; cancel.
- Photos: client resize and preview; server re-encoding with `sharp` (metadata removed); private
  storage; authorised streaming.
- Voice dictation for item name, notes and landmark.
- A live countdown to the donor-declared use-by time, corrected for clock skew.
- Automatic expiry by a 30-second sweeper.
- A shared state-machine helper used by every donation transition.

**Not built:** allocation, offers, notifications, Socket.IO (Phase 5); pickups, condition
checklist, OTP (Phase 6); rerouting, WasteRoute, animal rules (Phase 7); safety reports (Phase 8);
admin donation management (Phase 10, ADR-0015 D12). Nothing in the UI refers to collection or
matching: the post button reads "Post listing", not "find a collector".

## 2. Prerequisites from Phases 0–3 (reused, unchanged)

`authenticate`, `authorize`, `requireVerifiedEmail`, `validate`, `AppError` and the error envelope,
`recordAudit` with sessions, `limiters.uploads`, `detectDocumentType`, the ADR-0014 download
headers, `locationSchema`, SystemConfig (`pilot.*`), the client's `apiRequest`, TanStack Query,
`zodForm`, `LocationPicker`, `Field`/`Feedback`, `RequireRole`, `navigationFor`, the i18n gate, and
the Playwright stack with memory storage.

**Changed:** `config/storage.js` gains a `namespace` (`documents` | `donation-photos`); the default
stays `documents`, so Phase 3 behaviour is unchanged. `server.js` and `utils/shutdown.js` are
to start and stop the sweeper (planned, not built; PHASE-4-PLAN §47). New audit entities
(`donation`, `food_safety_rule`) and actions are added.
`buildAuditEntry` accepts `ip: 'system'` for exactly `admin.seeded`, `donation.expired` and
`food_safety_rule.created` (`AUDIT_SYSTEM_IP_ACTIONS`), and rejects any such entry that has an
actor with `SYSTEM_ACTOR_NOT_ALLOWED` (ADR-0015 D17, approved 2026-12-24, Option A; implemented
2026-12-24, PHASE-4-PLAN §47.1); every other action still gets `INVALID_IP` for `'system'`, and
every other audit check is unchanged. Expiry is still not wired or scheduled.

## 3. Data model

### 3.1 FoodSafetyRule

| Field                                                             | Type                                                                           | Notes                                                                                                      |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| category                                                          | enum (ADR-0015 D2: the approved list; P1 only if approved, recommended reject) | required                                                                                                   |
| storage                                                           | enum                                                                           | required                                                                                                   |
| basis                                                             | `max_hours_since_preparation` \| `label_use_by_date`                           | required                                                                                                   |
| maxHours                                                          | number, 0 < h ≤ 72                                                             | required iff basis is hours; absent otherwise                                                              |
| citations[1..5]                                                   | `{ source, provision, publishedOn, url, binding }`                             | all fields required; `url` must be https; activation needs at least one `binding: true` (ADR-0015 D1, D16) |
| rationale                                                         | string ≤ 1000                                                                  | required                                                                                                   |
| version                                                           | integer ≥ 1                                                                    | per category × storage                                                                                     |
| active                                                            | boolean, default `false`                                                       | set only by the activate action (ADR-0015 D16)                                                             |
| supersedes                                                        | ObjectId?                                                                      | previous version                                                                                           |
| approvalReference                                                 | string 1–200                                                                   | set only by the activate action; required there (ADR-0015 D16, proposed)                                   |
| createdBy, activatedBy, activatedAt, deactivatedBy, deactivatedAt |                                                                                | `createdBy` absent for seeded rules                                                                        |

Indexes: **unique** `{ category, storage, version }` (two concurrent new versions of one pair cannot share a number; the loser gets 409 `RULE_STATE_CONFLICT`); **partial unique** `{ category, storage }` where `active: true`.

### 3.2 Donation

| Field                                                  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| donor                                                  | User id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| donorOrganization                                      | Organisation id when the donor has a verified food business (S1 Sch II (1))                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| items[1..20]                                           | `{ name ≤ 80, category, diet: veg \| non_veg, quantity { value > 0, unit }, allergens { status, items[] }, ingredientFlags { flag: yes \| no \| unknown }, packaged? { useBy (date), bestBefore? (date, recorded only, never used for eligibility), labelStorage (room_temperature \| refrigerated \| frozen), batchNumber ≤ 40, manufacturedOn? (date), unopened: true, storedAsLabelled: true } }`. `packaged` is required iff the category is `packaged_sealed` (ADR-0015 D10). Categories: ADR-0015 D2. |
| servings                                               | integer 1–10 000 (donor estimate, shown as "about N people")                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| estKg                                                  | number 0 < kg ≤ 5 000                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| storage                                                | enum — one storage condition for the whole donation; items kept differently are separate donations                                                                                                                                                                                                                                                                                                                                                                                                          |
| preparedAt                                             | UTC; ≤ now + 5 min; required for non-packaged items                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| safeUntil                                              | UTC; > now; within every applicable rule. Shown to users only as the "donor-declared use-by time" (ADR-0015 D15); it is not a safety guarantee and not a packaged item's label Use-by date.                                                                                                                                                                                                                                                                                                                 |
| pickupWindow                                           | `{ start, end }`; `start < end`, `end > now`, `end ≤ safeUntil`                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| location                                               | GeoJSON point inside India (and inside the pilot radius when configured)                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| address                                                | `{ line1, line2?, city, state, postalCode, landmark? }`                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| notes                                                  | ≤ 500, optional                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| temperatureC                                           | number −30..100, optional (S1 Sch II (9); blank = not measured)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| photos[1..4]                                           | `{ _id, storageKey, mimeType, size, width, height }` — storage key never returned                                                                                                                                                                                                                                                                                                                                                                                                                           |
| declaration                                            | `{ version, acceptedAt }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| safetyCheck                                            | `{ checkedAt, rules: [{ ruleId, version, basis, maxHours? }] }`                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| status                                                 | `listed` \| `cancelled` \| `expired`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| cancelledAt, cancelReason (≤ 200, optional), expiredAt |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| currentTier, matchedOrg                                | not set in Phase 4 (Phase 5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Indexes: `location 2dsphere`; `{ status, safeUntil }` (sweeper and Phase 5 priority);
`{ donor, createdAt: -1 }`.

Migration: none. Both collections are new.

## 4. Safety validation (shared, pure)

`checkDonationSafety({ items, storage, preparedAt, safeUntil, pickupWindow, rules, now, useByCutoff })` returns
`{ ok, maxSafeUntil, appliedRules, errors[] }`:

1. For each item, find the active rule for `(item.category, storage)`. None → `SAFETY_RULE_MISSING`
   for that item (fail closed).
2. `max_hours_since_preparation` → limit `preparedAt + maxHours`. `label_use_by_date` → limit
   00:00 Asia/Kolkata at the **start** of the item's Use-by date under the `start_of_day` `useByCutoff` policy (ADR-0015 D10; Q12 approved 2026-12-22; the policy is a required argument, PLAN §7.2); Use-by date
   already begun → `USE_BY_DATE_PASSED`; missing → `USE_BY_DATE_REQUIRED` (this also refuses
   Best-Before-only and date-exempt items); `labelStorage` ≠ the donation's `storage` →
   `PACKAGE_STORAGE_MISMATCH`; `unopened`/`storedAsLabelled` not confirmed →
   `PACKAGE_CONFIRMATION_REQUIRED`. Best Before is never read here.
3. `maxSafeUntil` = the earliest limit across all items (strictest wins).
4. Errors: `SAFE_UNTIL_PAST`, `SAFE_UNTIL_EXCEEDS_RULE`, `PREPARED_AT_FUTURE`,
   `PICKUP_WINDOW_INVALID`, `PICKUP_WINDOW_ENDED`, `PICKUP_WINDOW_AFTER_SAFE_UNTIL`.

The client uses `maxSafeUntil` to suggest `safeUntil` (the donor may only shorten it). The server
reruns the check with rules loaded from the database at request time; the client result is never
trusted.

## 5. State machine

Shared table `DONATION_TRANSITIONS = { listed: ['cancelled', 'expired'] }` and `canTransition`.
Server helper `transition({ Model, id, from, to, set, filter, audit, session })`: a single
`findOneAndUpdate({ _id, status: from, ...filter }, …)` inside the caller's transaction with its
audit entry; no match → 409 `DONATION_STATE_CONFLICT` (or 404 when the document does not exist
for this caller). Phase 3's verification service keeps its own transitions (out of scope).

## 6. API (`/api/v1`)

Conventions as in PHASE-1 §5 and PHASE-3 §2. "Donor writer" = `authenticate` + role `donor` +
`requireVerifiedEmail`. Every route can also return 401, 403 `ACCOUNT_SUSPENDED`, 429 and 500.

| Method and path                                | Auth                         | Request                                         | Success                                                                                                     | Errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------- | ---------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /food-safety-rules`                       | donor                        | none                                            | `200 { rules: [{ category, storage, basis, maxHours, citations: [{ source, provision }] }] }` (active only) |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST /donations`                              | donor writer, upload limiter | multipart: `data` (JSON ≤ 40 KiB), `photos` 1–4 | `201 { donation, serverTime }`                                                                              | 400 `VALIDATION_ERROR` (codes in §4 plus `ALLERGENS_REQUIRED`, `DECLARATION_REQUIRED`, `DECLARATION_VERSION_INVALID` (no valid version), `SAFETY_RULE_MISSING` on `items` before admission, `OUTSIDE_SERVICE_AREA`, `PHOTOS_REQUIRED`, `PHOTO_LIMIT`, `DATA_TOO_LARGE` on `data`), `FILE_TOO_LARGE`, `FILE_TYPE_NOT_ALLOWED`, `PHOTO_HEIC_NOT_SUPPORTED`, `IMAGE_INVALID`, `UPLOAD_TIMEOUT`; 403 `ORGANIZATION_NOT_VERIFIED`; 429 `RATE_LIMITED` (the donor already has 2 posts in progress); 503 `STORAGE_UNAVAILABLE` |
| `GET /donations/mine`                          | donor                        | query `status`, `page`                          | `200 { items, total, page, pageSize: 20, serverTime }`, newest first                                        | 400 `STATUS_INVALID`, `PAGE_INVALID`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET /donations/:id`                           | donor (owner) or admin       | none                                            | `200 { donation, serverTime }`                                                                              | 404 `NOT_FOUND` (also for other donors' donations)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST /donations/:id/cancel`                   | donor writer (owner)         | `{ reason? }`                                   | `200 { donation, serverTime }`                                                                              | 404; 409 `DONATION_STATE_CONFLICT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `GET /donations/:id/photos/:photoId`           | owner or admin               | none                                            | `200` image, `inline`                                                                                       | 404; 503                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET /admin/food-safety-rules`                 | admin                        | query `active`                                  | `200 { rules }` (all versions)                                                                              |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST /admin/food-safety-rules`                | admin                        | rule fields                                     | `201 { rule }` (inactive)                                                                                   | 400 (`CITATION_REQUIRED`, …)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /admin/food-safety-rules/:id/versions`   | admin                        | rule fields except category/storage             | `201 { rule }` (new inactive version; the active one is unchanged)                                          | 404; 409 `RULE_STATE_CONFLICT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /admin/food-safety-rules/:id/activate`   | admin                        | `{ approvalReference }`                         | `200 { rule }` (the previous active version of the pair is deactivated in the same transaction)             | 400 `CITATION_BINDING_REQUIRED`, `APPROVAL_REFERENCE_REQUIRED`; 404; 409 `RULE_STATE_CONFLICT`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /admin/food-safety-rules/:id/deactivate` | admin                        | none                                            | `200 { rule }`                                                                                              | 404; 409 `RULE_STATE_CONFLICT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

`serverTime` is included in donation responses so the client can correct its countdown for clock
skew (the HTTP `Date` header is not exposed to cross-origin scripts). The client records
`receivedAt`, the device time when that response arrived, with the response itself
(`fetchMyDonations`), so the query cache keeps the two together; the countdown's offset is
`serverTime − receivedAt` of the same response. Every reload therefore uses its own pair, and
cached data shown again later is not re-timed from when it is shown, which would show more time
left than there is. Network delay only makes `receivedAt` later, so it can only make the
countdown show slightly less time left, never more.

Posting order: authenticate → role `donor` → verified email → upload limiter → `Idempotency-Key`
header → admission → upload deadline → multer (memory; `files` 4, `fileSize` 5 MiB, `fields` 1,
`fieldSize` 40 KiB, `parts` 5) → account and organisation checks → idempotent replay → parse and
validate `data` → load active rules and run §4 → decode and re-encode photos (`sharp`) in the
shared processing slot → store photos → transaction (insert donation + audit `donation.created`)
→ on any failure after storing, delete the stored photos (as Phase 3 does for documents).

Before admission: once the donor's role, verified email, upload limit and `Idempotency-Key` are
checked, a post that cannot succeed is refused before it is admitted or its body is read, and takes
no place. An ineligible donor (the same rule as on posting: suspended, or a linked food business
that is not verified) gets 403, even when the server is full. While posting is closed, a post
without a key, or with a key that has none of this donor's listings, is refused with 400 ahead of
any body or schema check: `DECLARATION_VERSION_INVALID` on `declaration.version` when there is no
current declaration version, otherwise `SAFETY_RULE_MISSING` on `items` when no food-safety rule is
active (the body is unread, so no item is named; active rules are read only when a declaration
version exists). Today the declaration `2026-12-v1` exists and no rule is active, so the second
applies. Only a retry whose key already has one of the donor's listings goes on to admission, so
that its fingerprint can be compared. A database failure in this step is a 500 before the upload.
Eligibility is checked again once the body has arrived.

Admission: at most 6 posts per API process may be in progress at once, from admission until the
response is over and the post's work has ended, and at most 2 of them from one donor
(`maxPendingPerUser`, counted for the authenticated `req.auth.userId`). A further post, a post
that arrives while the server is shutting down, or one whose client has already disconnected is
refused with 503 `STORAGE_UNAVAILABLE` before its body is read; a donor's third post while two
are in progress is refused with 429 `RATE_LIMITED`, also before its body is read, and logged as
`donation_upload_per_user_limit` with no user details. Shutdown is checked first, then the
overall limit, then the donor's; a refused post takes no place, and both counts are freed
together, once. Photos are decoded one post at a time; a post that waits more than 15 s for its
turn, or is still waiting at shutdown, is also refused with 503 `STORAGE_UNAVAILABLE`, and
nothing is stored.

Retries at the donor limit: a retry with the same `Idempotency-Key` is admitted like any post, so
while the donor has two other posts in progress it is refused with 429 `RATE_LIMITED`. The server
can replay a completed listing only after reading the body and comparing the fingerprint of its
data and photo bytes with the stored one; once a place is free, the same retry is replayed (or
refused with 409 `IDEMPOTENCY_KEY_REUSED` if it differs). The per-donor 429 carries
`Retry-After: 120`: the longest a place can stay held (the upload deadline), not a guaranteed
wait, since a place is usually freed sooner. Replaying before admission is deliberately not done:
without the body it would mean replaying on the key alone, weakening the fingerprint check, and
reading the body first would let a donor's retries get past the per-donor limit. The global and
shutdown 503 refusals carry no `Retry-After`. After posting closes, an eligible donor's retry of a
completed listing is still replayed when the key and fingerprint match (409 if they do not); a
donor who is no longer eligible cannot replay it.

Upload deadline: the whole request body must arrive within 120 s (`UPLOAD_DEADLINE_MS`). The clock
starts after admission, just before multer, so the earlier steps and photo processing are not
counted, and it stops as soon as the body has arrived. Otherwise the post is answered 400
`UPLOAD_TIMEOUT` with `Connection: close` and its connection is closed; nothing is processed or
stored, and the timeout is logged as `donation_upload_timeout`. The server-wide `requestTimeout` is
unchanged.

Listing size: the `data` part may be at most 40 KiB of UTF-8 (`DONATION_LIMITS.dataMaxBytes`,
shared by client and server and used as multer's `fieldSize`). This is the largest listing that
passes `createDonationSchema` (38,108 bytes with every field at its maximum), rounded up; a
shared test recomputes it, so a schema change that outgrows the limit fails. A larger `data`
part, which only a hand-built request can produce, is refused with 400 `VALIDATION_ERROR` and
details `[{ path: 'data', code: 'DATA_TOO_LARGE' }]` before anything is processed or stored. The
client has a message for `DATA_TOO_LARGE` (and `UPLOAD_TIMEOUT`), but neither is shown yet:
Post food has no submit path.

## 7. Sweeper (`server/src/jobs/sweeper.js`, planned, not built)

- `createSweeper({ now, logger, intervalMs = 30_000, batchLimit = 100 })` with `start()`, `stop()`
  and `runOnce()`. Ticks never overlap; `stop()` waits for the running tick.
- Each tick repeats, up to `batchLimit`: in a transaction, `findOneAndUpdate({ status: 'listed',
safeUntil: { $lte: now() } }, { status: 'expired', expiredAt })` plus audit `donation.expired`
  with no actor and `ip: 'system'` (requires ADR-0015 D17). Safe on restart and with several
  instances (each donation expires once).
- Started by `server.js` after the database connects, never by `createApp` (tests stay
  deterministic); stopped during graceful shutdown before the database disconnects.
- Logs counts and errors only, never personal data.

## 8. Client

| Route                      | Roles        | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/donations/new`           | donor        | Post food (Warm Saffron mock): items with steppers, category and storage chips (pairs without an active rule disabled with "Not accepted yet: no active rule for this food and storage", never "unsafe"), diet, allergens (declared / none — must answer), optional ingredient flags, packaged-item label data ("Label Use-by / Expiry date" required; "Label Best before date (not used to decide eligibility)" optional; label storage condition; batch number) and the unopened / stored-as-labelled confirmations, prepared time, "donor-declared use-by time" (`safeUntil`; the cited rule's latest allowed time is shown as an upper bound and can only be shortened), pickup window, location (defaults to profile or business location) and address, notes, temperature, 1–4 photos with previews, the declaration (ADR-0015 D9) and a review card ("about N people", countdown to the donor-declared use-by time, and "Donor-declared. AnnMitra does not inspect, test, certify or guarantee food safety"). The post button reads "Post listing". The mock's "Safe to eat for" and "find a collector" wording is not used. All copy follows ADR-0015 D15. |
| `/donations`               | donor        | My donations: status, countdown, cancel with confirmation; empty state when none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/donations/:id`           | donor, admin | Detail; photos fetched as blobs (the access token is in memory).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/admin/food-safety-rules` | admin        | Active rules and history; create (inactive), new version, activate (binding citation required), deactivate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

- `useCountdown(safeUntil, serverTime)`: labelled "Time left until the donor-declared use-by
  time"; offset = serverTime − local receive time; updates each second visually; `aria-live="polite"` announces only at coarse steps (1 h, 30 min, 10 min,
  ended); "Donor-declared use-by time passed" at zero; respects reduced motion.
- `<VoiceInputButton>` (ADR-0015 D8): rendered only if `SpeechRecognition` or
  `webkitSpeechRecognition` exists; a privacy notice; appends to the field, never submits.
- Photos: `accept="image/jpeg,image/png"`; canvas resize to a longest edge of 2048 px (this also
  drops metadata on the client side; the server strips again regardless).
- Navigation: donor gets "Post food" and "My donations"; admin gets "Food safety rules". The donor
  dashboard card shows active listings, or an empty state. No fake data.
- English strings for every new server code, worded per ADR-0015 D15; Hindi and Punjabi stay
  drafts. The declaration `2026-12-v1` is in English only, in shared code (ADR-0015 D9).

## 9. Security and privacy

- Two layers: route role checks; services filter by `{ _id, donor: callerId }` (or admin), so
  others get 404 and existence is not revealed.
- Zod with unknown keys stripped; `sanitizeFilter` on; the multipart `data` field is parsed with
  `JSON.parse` inside a try and validated like a JSON body.
- Photos: type from bytes; HEIC detected and named; re-encoded by `sharp` with a pixel limit;
  metadata removed; private storage; never served with a client-supplied type.
- Exact address and location are returned only to the owner and admins.
- Audit: `donation.created`, `donation.cancelled`, `donation.expired`, `food_safety_rule.created`,
  `food_safety_rule.versioned`, `food_safety_rule.activated`, `food_safety_rule.deactivated` (rules
  with before and after; `food_safety_rule.activated` includes the `approvalReference`).
  `donation.expired` and seeded `food_safety_rule.created` entries need ADR-0015 D17 (no request).
  Entries never contain photos, addresses or donor free text; the admin-entered
  `approvalReference` is the only free text and must not contain personal data.
- Upload rate limit: the existing per-user `RATE_LIMIT_UPLOADS_PER_USER`; no new environment
  variables.

## 10. Reference data and seeding

`server/src/scripts/seedReference.js` (`npm run seed:reference --workspace server`; only if
ADR-0015 D17 is approved, otherwise rules are created only through the admin API) inserts only the
candidate rules the owner has **individually approved** (ADR-0015 §5.2, D16), always **inactive**,
idempotently, with audit `food_safety_rule.created`. It refuses a rule without a binding citation,
skips a pair that already has a rule with the same version and citations, and never overwrites or
activates anything. Activation is a separate admin action with an approval reference. Its data
file contains no rule until an approval is recorded in ADR-0015. With no approved rule the script
inserts nothing, and posting fails closed. There is no development sample rule set (ADR-0015 D1).

## 11. Tests

- **Shared unit:** schemas (every field and code); `checkDonationSafety` (each error, fail closed
  without a rule, strictest item wins, Use-by cut-off at the start of the date in IST across UTC
  midnight, Best Before ignored even when later than Use-by, Best-Before-only item refused,
  label-storage mismatch, missing confirmations, clock-skew bound on `preparedAt`); transition table;
  declaration text hash pinned per approved version.
- **Server unit:** state-machine helper; photo processing (EXIF/GPS present in a real camera JPEG
  fixture and absent after; PNG text chunks removed; HEIC refused; corrupt image and pixel-bomb
  refused; orientation applied); sweeper with an injected clock.
- **Server integration (in-memory replica set):** posting success and every 400/403/409/503;
  roles (NGO, volunteer, partner, admin → 403), unverified email, suspended, unverified food
  business; other donors' donations → 404; service radius on and off; stored photos deleted on
  failure; concurrent cancels (one 200, one 409); expiry exactly once with two sweepers; rules
  admin 403 for non-admins, rules created inactive, activation refused without a binding citation
  or an approval reference, versioning, one active rule under concurrent activation, audit before
  and after; posting refused with `DECLARATION_VERSION_INVALID` while the approved-version map is
  empty; seed script with an empty data file inserts nothing, and a seeded rule is inactive; audit
  `ip: 'system'` accepted only for the D17 actions and still refused for every other action;
  Phase 3 documents still stored under `documents`.
- **Client:** form validation and the rule's upper bound on the donor-declared use-by time;
  disabled pairs without rules; the English locale contains none of the ADR-0015 D15 forbidden
  phrases; voice
  button absent and present (mocked API); countdown with fake timers and skew; cancel flow; admin
  rules page; axe on every new page.
- **End to end (Playwright):** the test-only stack (`client/e2e/stack.mjs`) passes a fixture
  declaration version to the server in-process; an admin creates a fixture rule and activates it
  with a test approval reference → donor posts with a photo, sees the countdown, cancels; axe
  including colour contrast.
- No skipped, focused, `todo` or `fixme` tests; Phase 0–3 tests unchanged.

## 12. Acceptance criteria

1. ADR-0015 and this document approved as documentation. Every other ADR-0015 §8 item is decided
   separately; nothing unapproved is seeded, active or published.
2. In tests, with in-process fixture rules and a fixture declaration version, a verified-email
   donor (and, with a food business, a verified one) posts a complete listing with 1–4 photos.
   Without an approved declaration version and an active rule, posting is refused. Every other
   role and state is refused with the documented code.
3. The server refuses: no active rule (fail closed); `safeUntil` past or beyond the strictest
   rule; pickup window invalid, ended or after `safeUntil`; packaged item without Use-by (including
   Best-Before-only and date-exempt items), with its Use-by date begun, with a label storage that
   differs from the donation's, or without the confirmations; allergens unanswered; no approved
   declaration version; outside the configured service radius; wrong photo type,
   size, count, HEIC or undecodable image.
4. Stored photos contain no metadata; storage keys never leave the server; photos only reach the
   owner and admins.
5. Within about 30 s of `safeUntil`, a listed donation becomes `expired` exactly once, with one
   audit entry, even with two sweepers (the audit entry requires ADR-0015 D17).
6. Cancel works only from `listed`; concurrent cancels give exactly one success.
7. Rules are created and seeded inactive; activation needs a binding citation and an approval
   reference; changes create versions; at most one active rule per pair; every change audited.
8. The UI shows the countdown to the donor-declared use-by time and the no-certification
   statement, follows ADR-0015 D15 everywhere, never calls food safe, verified or certified, and
   never presents Best before as a deadline; the mic only where supported, with the privacy notice;
   axe passes.
9. No fake data, no dead buttons, nothing from later phases shown.
10. All earlier tests pass unchanged; `npm audit` 0 vulnerabilities (with and without dev
    dependencies), including `sharp`.

## 13. Verification commands (PowerShell, repository root)

```powershell
npm run check
npm run test --workspace shared
npm run test --workspace server
npm run test --workspace client
$env:CI='1'; npm run test:e2e --workspace client; Remove-Item Env:CI
npm audit; npm audit --omit=dev
git diff --check
git grep -nE "\.(only|skip|todo)\(|test\.fixme" -- "*.test.js" "*.test.jsx" "*.spec.js"
```

Test counts must be at least the Phase 3 baseline (shared 135, server 689, client 123,
end-to-end 7) plus the new tests.

## 14. Known limitations (expected at approval)

- Under the ADR-0015 §8 recommendations (C1 withdrawn, C2–C4 held), **nothing can be posted in any
  deployed environment**: the declaration `2026-12-v1` exists, but no rule is active. If C2–C4 are
  later approved and activated, sealed packaged food with a Use-by date is the only postable food.
  Cooked meals, rice, roti/bread, sweets, unpackaged dairy, raw produce, hot-held, chilled or frozen
  cooked food, Best-Before-only and date-exempt items stay refused.
- Legal questions Q13, Q15–Q17 and Q19 (ADR-0015 §6) are open; `2026-12-v1` is a college-project
  choice, not an answer to Q13. **Legal review is a CEC Landran
  pilot blocker** (ADR-0015 §7), together with the amendment rechecks (Q8, Q10).
- Until at least one rule is active, no listing can be posted in any deployed environment.
- Rule changes are not retroactive; Phase 5 must re-check listings before each offer (ADR-0015 D13).
- Photos share the Cloudinary live-test gap of ADR-0014; ClamAV remains a Phase 11 blocker.
- Web Speech is unavailable in some browsers and sends audio to the browser vendor.
- A network retry of `POST /donations` could create a duplicate listing. Since 2026-12-22 the
  server honours `Idempotency-Key` and the client sends one key per submission (patch 3); this
  takes effect when Post food's submit is connected (not approved yet).
- Software cannot verify that an activation's approval reference is genuine; this relies on
  admin governance (ADR-0015 D16).
- **Posting places can still be monopolised with several accounts (Finding 2: mitigated, not
  resolved).** Admission (§6) allows 6 posts per API process and, since PHASE-4-PLAN §44, at most
  2 per donor, so one account can no longer take every place. Since PHASE-4-PLAN §45, while
  posting is closed only a retry of an existing listing is admitted at all, so the risk applies
  once posting opens. An admitted post still keeps its
  place until its body arrives or the 120 s upload deadline passes, so **three or more verified
  donor accounts** sending posts slowly can still make every other donor's post fail with 503
  `STORAGE_UNAVAILABLE` for up to 120 s at a time. The limit is per account, not per person,
  and per API process. A minimum upload rate or idle-body timeout would also cover this; it is
  not decided, and the residual risk needs an owner review before any pilot. The 120 s deadline
  stays as documented: it assumes a sustained upload of about 1.4 Mbit/s for four 5 MB photos
  (PHASE-4-PLAN §42).

## 15. Implementation readiness (2026-12-21)

"Fixtures" = buildable and testable now with in-process fixture rules and a fixture declaration
once items 1 and 7 of ADR-0015 §8 are approved; the sweeper and seed script also need item 8
(D17). "Blocked" = needs a decision or evidence before it can be used outside tests.

| Area                          | Specified in     | Fixtures                                                                      | Blocked by                                                                                   |
| ----------------------------- | ---------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Models and indexes            | §3               | Both models, partial unique active index, `{ status, safeUntil }`             | Category list final only after §8 item 2 (recommended: unchanged)                            |
| API contracts and error codes | §6, §4           | All routes and codes                                                          | —                                                                                            |
| RBAC and ownership            | §6, §9           | Donor writer, owner-or-admin reads, admin rules, 404 for others               | —                                                                                            |
| Photo validation, `sharp`     | §6, §9, ADR D5   | Byte sniffing, HEIC refusal, re-encode, metadata removal, private namespace   | Production: ADR-0014 ClamAV and live Cloudinary (Phase 11)                                   |
| Donor declaration             | ADR D9           | `2026-12-v1` (college project), text shown first, version stored, hash pinned | Legal review of the text before any real pilot (Q13, Q17, Q19)                               |
| Expiry and dates              | §4, §7, ADR D10  | Cut-off as injected policy (PLAN §7.2), Best Before ignored, countdown        | Cut-off `start_of_day` approved 2026-12-22 (§8 item 6); sweeper audit needs item 8 (D17)     |
| Rule administration           | §6, §10, ADR D16 | Inactive create, versions, activation with citation and approval reference    | Any real rule: §8 item 4 (C2–C4 recommended hold); seed script needs item 8                  |
| Audit logging                 | §9, ADR D17      | All actions with request context                                              | `ip: 'system'` actions need item 8                                                           |
| Tests                         | §11              | All suites, with fixtures only                                                | Sweeper-audit, seed-script and `ip: 'system'` tests need item 8                              |
| Failure conditions            | §4, §12 item 3   | Fail closed: no rule, no declaration, every validation code                   | —                                                                                            |
| Security and privacy          | §9               | Ownership filters, no storage keys, no personal data in logs or audit         | —                                                                                            |
| Wording (ADR D15)             | §8               | English strings and forbidden-phrase test                                     | Hindi and Punjabi publication (ADR-0009, Q17)                                                |
| Deployed posting              | ADR §7           | —                                                                             | §8 items 4 and 5, then activation with approval reference                                    |
| CEC Landran pilot             | ADR §7           | —                                                                             | Legal review; amendment and IFSA rechecks; an active approved rule and declaration; ADR-0014 |

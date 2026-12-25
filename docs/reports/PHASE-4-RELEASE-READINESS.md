# Phase 4 release-readiness report (2026-12-22)

**Update (2026-12-23):** at the time of this update, HEAD was `1c70ed8` on `phase-4`, two
commits ahead of `origin/phase-4` and not pushed. Sections 1–13 below record the 2026-12-22
state and are kept unchanged; see §14 for the verification recorded on 2026-12-23.

Branch `phase-4`, HEAD `a91d862`, all work uncommitted. Local verification only: **no remote CI
run, no real Cloudinary account, no real MongoDB deployment, no real phone photos.**

## 1. Executive summary

Phase 4 engineering is **ready for owner review**, not for a pilot or production. Donation routes
are mounted (patch 7), but every new post is refused (`SAFETY_RULE_MISSING` before admission; §21):
the declaration `2026-12-v1` is set for this college project but not legally approved, no
food-safety rule is active, and the Post food page has no submit path. All local checks pass under
Node 22.24.0 and Node 26.15.1. What blocks posting is legal and food-safety approval, not
engineering.

| State                                    | Items                                                                                                    |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Implemented and tested locally           | Rule administration, safety check, donation create/list/read/cancel, photo pipeline, idempotency, wiring, Post food (closed), My listings, expiry functions, export and orphan-report functions |
| Tested against a real external service   | None (Cloudinary, production MongoDB, SMTP and phone photos are untested)                                  |
| Pending owner approval                   | C2–C4 rules, connecting Post food submit, retention periods, translations, legal review of the declaration |
| Not implemented (by decision)            | Expiry schedule, export route, orphan deletion, Phase 5 (offers, allocation, Socket.IO)                    |

## 2. Tests and actual results

Windows 11, one worker, suites run one at a time.

| Check                                    | Node 22.24.0                     | Node 26.15.1        |
| ---------------------------------------- | -------------------------------- | ------------------- |
| Prettier, ESLint, `git diff --check`     | pass (rerun after doc formatting) | pass                |
| Shared                                   | 320 passed                       | 320 passed          |
| Server | 964 passed | 964 passed |
| Real `sharp` (2 files)                   | 10 passed                        | 10 passed           |
| Client                                   | 400 passed                       | 400 passed          |
| Production build                         | pass                             | pass                |
| Playwright (Chrome)                      | 7 passed                         | 7 passed            |
| `npm audit` / `npm audit --omit=dev`     | 0 / 0 vulnerabilities            | —                   |

Failures seen today: one combined run was **stopped by the system for low memory** (not a test
failure) and rerun in parts; one format check failed because a document had not been formatted
yet (fixed, rerun). No test failed.

Both runtimes give the same final server count (964); Node 26 was rerun at the freeze.

## 3. Threat model and security findings

| Threat                              | Entry point                         | Existing protection                                                                                  | Evidence                                                      | Remaining risk                                   |
| ----------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------ |
| Donor account compromise            | `/auth/*`                           | bcrypt, login/IP rate limits, rotating refresh sessions, reuse detection (Phases 1–2)               | `auth*.test.js`                                               | No MFA (approved Phase 1 scope)                  |
| Role escalation (NGO, volunteer)    | donation and rule routes            | `authorize(...)` on every route; role is server-side                                                 | `donations.test.js` role matrix, `foodSafetyRules.test.js`   | —                                                |
| Cross-user access / IDOR            | `/donations/:id`, cancel, photo     | owner filter; 404 (not 403) for others so ids cannot be probed                                       | "another donor and an NGO get 404 / 403"                      | —                                                |
| Malicious uploads                   | `POST /donations` multipart         | byte-sniffed type only; 5 MiB; 1–4 files; 1 text field; parts limit; pixel limit from header; `sharp` `failOn:'warning'`, re-encode | `donations.domain`, `photoProcessor*`, `realPhotos`, multipart abuse tests | Real phone photos untested                       |
| Storage URL exposure                | photo route                         | Cloudinary `authenticated` type; photos served only through the authorised route                     | `storage.test.js`, `phase4-wiring`                            | Not tested against real Cloudinary               |
| Replay / idempotency abuse          | `Idempotency-Key`                   | per-donor unique key + request fingerprint; reuse with other body → `IDEMPOTENCY_KEY_REUSED`        | concurrent-retry tests                                        | —                                                |
| Rate-limit bypass                   | all API                             | global per-IP limit; per-user upload limit                                                           | `http-baseline`, `phase4-patch2` (exact 429)                  | Behind a proxy, needs correct `TRUST_PROXY`      |
| Token misuse                        | `Authorization` header              | short-lived JWT, session check, password-change invalidation (Phase 1)                               | `auth*.test.js`                                               | —                                                |
| Admin rule manipulation             | `/admin/food-safety-rules`          | admin only; activation needs a binding citation and approval reference; audited                     | `foodSafetyRules.test.js`                                     | A genuine approval reference cannot be verified by software (documented) |
| Audit-log leakage / tampering       | audit writes                        | no rationale/citation text, no storage keys; append-only API; written in the same transaction       | `audit.service.test.js`, export test                          | IP retention undecided                           |
| Partial transactions                | create, cancel, expire, activate    | MongoDB transactions; photo cleanup on failure; unknown commit keeps photos and logs                 | storage-failure and audit-failure tests                       | Orphans possible after unknown commits (report exists, no deletion) |
| Malformed input                     | all bodies and queries              | strict Zod schemas, `sanitizeFilter`, operator objects refused, duplicate `page` refused             | adversarial tests                                             | —                                                |

**No new vulnerability was found in this audit** (manual code review plus the automated tests
named above; no penetration test or external scanner was run). Severity of open items: none critical or high;
the medium items are the untested external services (Cloudinary, real photos) and the undecided
retention of IP addresses and orphan photos.

## 4. Fixes applied today

| Issue                                                                 | Fix                                                                                    | Evidence                                     |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------- |
| Malformed rule data (`[{}]`, `[null]`) could count as a rule or crash Post food | `availablePairs` accepts only known category and storage values                        | 5 tests; 4 fail without the fix              |
| Post food could validate on a forced submit while closed              | `submit` returns before validation while closed                                         | forced-submit test fails without the guard   |
| Patch 7 file had CRLF line endings and a cp1252 byte                  | re-encoded as UTF-8 / LF                                                               | `git apply --check --whitespace=error`       |

Tests added (no code change needed): exact response fields for every donation endpoint; My
listings empty, past the last page, repeated `page`; expiry at exactly the use-by instant and
never for cancelled listings; status labels; wrong-name file field, extra text field and
non-multipart body refused with nothing stored. The extra-field test passes even without the
service's own check, because multer's `fields: 1` refuses first: two layers, one test.

## 5. Privacy and data lifecycle

| Data                                    | Purpose                         | Where                       | Who can read via API                    | Logged?                 | Retention         |
| --------------------------------------- | ------------------------------- | --------------------------- | --------------------------------------- | ----------------------- | ----------------- |
| Name, email, phone                      | account, contact                | `users`                     | self; admin                             | no                      | **undecided**     |
| Password hash                           | sign-in                         | `users`                     | never                                   | no                      | account lifetime  |
| User and organisation location, address | pickup, Phase 5 matching        | `users`, `organizations`    | self; admin                             | no                      | **undecided**     |
| Verification documents                  | organisation verification       | Cloudinary `documents`      | owner; admin                            | no                      | **undecided**     |
| Donation address, location, notes       | pickup                          | `donations`                 | owner; admin                            | no                      | **undecided**     |
| Donation photos (EXIF/GPS removed)      | listing                         | Cloudinary `donation-photos`| owner; admin                            | key never logged        | **undecided**     |
| IP address | security audit | `auditlogs`, `sessions` | no API (database only; no audit-log read route exists) | no | audit logs **undecided**; sessions removed by TTL on `absoluteExpiresAt` |
| Idempotency key and fingerprint         | duplicate protection            | `donations`                 | never                                   | no                      | with the donation |

No unnecessary collection found (manual review of the models, not an automated check). Phase 5 must keep the exact address hidden until a collector
accepts (stated in the Post food copy). No deletion or retention change was made.

## 6. Accessibility

Automated: axe assertions in 10 client test files (sign-in, Phase 3 screens, Post food, My
listings, donation form and list, rule admin, and the unrouted live pickup preview). Manual, in
Chrome: Post food and My listings at 390 and 1280 px had no horizontal overflow and no console
errors (login was compared by screenshot only); reduced motion shows content immediately with no animation. Keyboard: tabbing
through Post food and pressing Enter on every control sent nothing. **Not done:** a tablet
viewport check and a manual screen-reader pass.

## 7. Performance

| Query                         | Index                                  | Finding                                                                                     | Priority |
| ----------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------- | -------- |
| My listings                   | `{ donor, createdAt: -1 }`             | index-backed sort and skip; page size fixed at 20                                           | —        |
| Expiry sweep                  | `{ status, safeUntil }`                | index-backed, batch limit                                                                   | —        |
| Idempotency lookup            | partial unique `{ donor, idempotencyKey }` | index-backed                                                                            | —        |
| Orphan-photo report           | none on `photos.storageKey`            | batched `$in` scans; report-only and not mounted. An index would add one multikey entry per photo on every write | P2       |
| Donor export                  | `{ donor, createdAt }`                 | unbounded by design (all of one donor's listings); tested with 250                         | P2       |

No load test was run.

## 8. Dependencies

`npm audit`: 0 vulnerabilities (all and production-only). No unused runtime dependency (font
packages are imported in `client/src/styles/fonts.js`). One native package: `sharp` 0.35.6 (exact
pin); the lockfile includes Windows and Linux x64 binaries, so `npm ci` works on CI's ubuntu
runner. No upgrade was made. An SBOM was not generated (would need an extra tool).

## 9. Operational readiness

Developer setup and troubleshooting: `docs/DEVELOPMENT.md`. Environment variables:
`.env.example` (no real values); production refuses to start without SMTP and Cloudinary.

Before a pilot (none done):

- [ ] MongoDB replica set (transactions are required).
- [ ] Cloudinary account with a private `annmitra/donation-photos` folder; live upload, read, delete test.
- [ ] Credentials in a secret store.
- [ ] Backups and a **tested** restore.
- [ ] Alerts on `donation_photo_processing_failed`, `donation_photo_cleanup_failed`, `donation_commit_unknown`.
- [ ] CI run on ubuntu / Node 22.
- [ ] Rollback plan: `git apply -R` of patches 6 → 7 → 3; no migrations to undo.

Incident notes (from code reading; only the storage case is tested): database unreachable at
startup → the server logs and exits (`server.js`); a connection lost later is **not tested**;
storage down → 503 and stored photos are cleaned up (tested: "removes already stored photos
when storage fails part-way"); authentication secret
leak → rotate `JWT_ACCESS_SECRET` (invalidates current access tokens) and revoke sessions in the
database (refresh sessions are stored there, not signed with that secret).

## 10. Owner decisions required

1. Declaration wording: `2026-12-v1` set 2026-12-25 for this college project (§21); legal review
   of it is still required before any real pilot.
2. C2–C4 food-safety rules.
3. D17 (request-less audit): approved 2026-12-24 and implemented, steps 1 and 2 (§19, §20,
   PHASE-4-PLAN §47). Still open: whether and when the sweeper runs (PHASE-4-PLAN §47.5).
4. Connecting Post food's submit.
5. Retention periods (accounts, donations, photos, IP addresses, orphans).
6. Hindi and Punjabi translations of the Phase 4 text.

## 11. Commands used

```sh
npm run format:check; npm run lint; git diff --check
(cd shared && npx vitest run)
(cd server && npx vitest run --maxWorkers=1)
(cd server && npx vitest run tests/unit/photoProcessor.sharp.test.js tests/integration/donations.realPhotos.test.js)
(cd client && npx vitest run --maxWorkers=1)
npm run build; (cd client && npm run test:e2e)
npm audit; npm audit --omit=dev
```

Node 22: the same commands with the official Node 22.24.0 zip first on `PATH`.

## 12. Git status

Nothing staged, committed or pushed. See the final report in the conversation for the file list.

## 13. Evidence notes (freeze check, 2026-12-22)

Every row in §3 names its test file; claims checked against code during the freeze: per-user
upload limiter wired for `POST /donations` (`app.js` `uploadLimiter: auth.limiters.uploads`);
refresh-token reuse detection (`session.service.js`); activation needs a binding citation and an
approval reference (`foodSafety.service.js`, tests "requires an approval reference", "refuses a
rule without a binding citation"); page size 20 (`MY_DONATIONS_PAGE_SIZE`).

**Not verified by any test or real run:** Cloudinary (`authenticated` delivery is asserted on the
request the code builds, never against a real account), production MongoDB, SMTP delivery, real
phone photos, CI on ubuntu, behaviour after a lost database connection, screen readers, tablet
layout, performance under load.

## 14. Verification at `1c70ed8` (2026-12-23)

Adds the donation upload hardening (PHASE-4-PLAN §42). Local only: **Windows, Node 26.15.1;
Node 22 and CI on ubuntu were not run.** No real Cloudinary account, MongoDB deployment or phone
photos.

| Check (PHASE-4 §13)                                    | Result                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------- |
| `npm run check` (format, lint, all suites, build)      | pass; client 402 passed within it                                         |
| Shared / server                                        | 320 / 1006 passed                                                         |
| Real `sharp` (2 files)                                 | 10 passed                                                                 |
| Client (`npm run test --workspace client`, standalone) | **failed: 3 of 402**, all `Test timed out in 5000ms`, in the set in §14.1 |
| Production build                                       | pass                                                                      |
| Playwright (`CI=1`, Chrome)                            | 7 passed                                                                  |
| `npm audit` / `npm audit --omit=dev`                   | 0 / 0 vulnerabilities                                                     |
| `git diff --check`; focused or skipped tests           | clean; none found                                                         |

### 14.1 Intermittent client timeouts

In full client runs, tests in `phase3.test.jsx`, `auth.test.jsx`, `donationForm.test.jsx` and
`rulesPage.routing.test.jsx` sometimes exceed vitest's 5 s timeout or do not find an expected
heading; each file passes when run alone. The same failures occur on `9ebce57`, before the
upload hardening, so they are not caused by it. They are unresolved and tracked separately;
until they are fixed, a single full client run is not reliable evidence either way.

Engineering status is unchanged: ready for owner review, **not** for a pilot or production.
Every post is still refused until a declaration and a rule are approved (§10).

## 15. State after the PR #2 merge (2026-12-23)

PR #2 was merged into `main` as `52ec360`, including two commits after §14: `33148d2` (countdown
timing and listing-size fixes from the PR review) and `192b1d6` (client test worker limit); see
PHASE-4-PLAN §43. Both GitHub CI checks passed on `192b1d6`.

| Check at `192b1d6` (local: Windows, Node 26.15.1)       | Result                                                      |
| ------------------------------------------------------- | ----------------------------------------------------------- |
| `npm run check` (format, lint, all suites, build)       | pass: shared 325, server 1009, client 406                   |
| Real `sharp` and Playwright (same content, pre-commit)  | 10 and 7 passed                                             |
| Client standalone, `maxWorkers: 2` (two runs)           | 405 of 406 (one 5 s timeout), then 406 of 406               |
| GitHub CI (ubuntu)                                      | "Format, lint, test, build" and "End-to-end" both succeeded |

### 15.1 Client timeouts after the worker limit

The client suite now runs at most 2 workers (`maxWorkers: 2` in `client/vite.config.js`). In
measured standalone runs on this 8 GiB machine, the default (about 11 workers) peaked near
1.9 GB of Node memory and had 18 failures; 2 workers peaked near 0.7 GB and had 1 failure over
two runs. This reduces memory pressure but **does not eliminate** the timeouts: the heaviest
full-app tests (for example "adds and removes items, up to 20") can still pass Vitest's 5 s
limit when the machine is busy. §14.1 stays open; test timeouts were not changed.

### 15.2 Open before any pilot

- **One donor can hold all 6 posting places for up to 120 s** (PHASE-4 §14; PR review finding 2).
  Not fixed; needs an owner decision before any pilot.
- Everything in §10 and the pilot checklist is unchanged: no declaration or rule is approved, so
  every post is still refused, and nothing here is ready for a pilot or production.

## 16. Finding 2 mitigation (2026-12-23)

A donor may now have at most 2 posts in progress; a third is refused with 429 `RATE_LIMITED`
before its body is read (PHASE-4 §6, PHASE-4-PLAN §44). The overall limit of 6 and the 120 s
upload deadline are unchanged. Local verification only (Windows, Node 26.15.1): `npm run check`
passed with shared 325, server 1028 and client 406; CI has not run on this change.

**Status of §15.2's first item: mitigated, not resolved.** One account can no longer take every
place, but three or more verified donor accounts posting slowly still can, for up to 120 s at a
time (PHASE-4 §14). A minimum upload rate or idle-body timeout is not decided. This residual risk
needs an owner review before any pilot; everything else in §10 and §15.2 is unchanged, and every
post is still refused.

## 17. Eligibility before admission (2026-12-24)

A post that cannot succeed is now refused before it takes an upload place or its body is read:
an ineligible donor gets 403, and while posting is closed a post that is not a retry of an existing
listing gets the existing 400 `DECLARATION_VERSION_INVALID` (PHASE-4 §6, PHASE-4-PLAN §45). So,
while posting is closed, accounts can no longer hold upload places with posts that would be
refused anyway, except retries of their existing listings. A completed listing is still replayed after posting closes for an eligible donor
whose key and fingerprint match. §16's count (server 1028) was before `a73e348`, which added one
test (1029). Local verification only (Windows, Node 26.15.1): shared 325, server 1036, client
406, Prettier, ESLint and build passed, run step by step after a low-memory stop; CI has not run.

Finding 2 stays **mitigated, not resolved**: once posting opens, three or more verified donor
accounts can still fill the places for up to 120 s at a time (PHASE-4 §14).

## 18. State after the PR #3 merge (2026-12-24)

PR #3 was merged into `main` as `688c84e`, with the work in §16 and §17 (PHASE-4-PLAN §46). GitHub
CI passed on PR #3 and on the push to `main` (PHASE-4-PLAN §46), superseding "CI has not run" in
§16 and §17. A local `npm run check` at `688c84e` passed in a single run: shared 325, server 1036,
client 406 (1767 tests), Prettier, ESLint and build. Release readiness is unchanged: every post is
still refused, Finding 2 is mitigated, not resolved, and §10's pilot blockers remain.

## 19. D17 approved, not implemented (2026-12-24)

The owner approved ADR-0015 D17 (§8 item 8) as Option A: `ip: 'system'` with no actor for exactly
`admin.seeded`, `donation.expired` and `food_safety_rule.created`; every other action still needs a
valid client IP. The owner also clarified (2026-12-24) that a `'system'` entry with an actor is to
be rejected for all three actions. This supersedes "D17" as pending in §1 and §10 item 3. It is an
approval only: the audit service is unchanged, automatic expiry still cannot write its audit entry,
and no sweeper, expiry schedule or seed script exists or is enabled. Implementation plan and the
remaining decisions (when the sweeper runs, read-time expiry for Phase 5, retention): PHASE-4-PLAN
§47. Release readiness is otherwise unchanged; every post is still refused.

## 20. D17 audit rule implemented; expiry still not wired (2026-12-24)

The D17 audit rule is implemented as PHASE-4-PLAN §47.1, superseding "the audit service is
unchanged" in §19. `buildAuditEntry` accepts `ip: 'system'` for exactly `admin.seeded`,
`donation.expired` and `food_safety_rule.created`, only with no actor; such an entry with an actor
is rejected with `SYSTEM_ACTOR_NOT_ALLOWED`, every other action still gets `INVALID_IP` for
`'system'`, and real client IPs behave as before. `expireOne` now writes its `donation.expired`
entry through the real audit service, and an audit failure rolls the expiry back. Six files
changed: `audit.constants.js`, `audit.service.js`, `expireOne.js`, `donation.service.js` (comment
only), `audit.service.test.js` and `donations.test.js`.

Expiry is still not wired or scheduled: no sweeper exists and nothing calls `expireOne`. No seed
script exists, and food posting stays closed (no declaration version). The sweeper, its schedule,
read-time expiry for Phase 5, retention and every other pending ADR-0015 §8 item remain separate
decisions (PHASE-4-PLAN §47.3–§47.5). Release readiness is otherwise unchanged; this is not a
pilot or production authorisation.

## 21. Q13 declaration `2026-12-v1` (college project, 2026-12-25)

For this college-level academic project the owner set the donor declaration `2026-12-v1` (ADR-0015
D9, §8 item 5; PHASE-4-PLAN §48). It is not legal approval, qualified food-law review or FSSAI
certification, and no FSSAI compliance is claimed. Both server gates stay enforced: a current
declaration version and an active, cited food-safety rule. No rule is active, so a new post is
refused before admission with `SAFETY_RULE_MISSING` on `items`, taking no upload place and reading
nothing; Post food still has no submit path. This supersedes the declaration lines of §1 and §10
item 1 for the wording only: Every new post is still refused; existing idempotency-key retries may
replay or return 409. Legal review remains a pilot blocker (§10), and release readiness is otherwise
unchanged.

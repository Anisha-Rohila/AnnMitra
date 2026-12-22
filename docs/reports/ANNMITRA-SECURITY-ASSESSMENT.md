# Security assessment (2026-12-22)

Scope: all mounted routes (50, `ANNMITRA-API-INVENTORY.md`) and the client. Method: code
reading plus the existing automated tests named below; **no penetration test or external
scanner was run**. Builds on `PHASE-4-RELEASE-READINESS.md` §3 (Phase 4 threat model), which is
not repeated here.

## Role–permission matrix (from `authorize(...)` in route files; Verified by route tests)

| Area                                   | Donor | NGO | Partner | Volunteer | Admin | Ownership                                  |
| -------------------------------------- | ----- | --- | ------- | --------- | ----- | ------------------------------------------ |
| Auth, own profile, own sessions        | ✓     | ✓   | ✓       | ✓         | ✓     | own only (`revokeOwnSession` filters user) |
| Own organisation + documents           | ✓     | ✓   | ✓       | —         | —     | own organisation only                      |
| Own ID-verification documents          | —     | —   | —       | ✓         | —     | own only                                   |
| Donations: post, mine, cancel          | ✓     | —   | —       | —         | —     | owner; others get 404                      |
| Donation read, donation photo          | ✓     | —   | —       | —         | ✓     | owner or admin                             |
| Active food-safety rules (summary)     | ✓     | —   | —       | —         | —     | —                                          |
| Admin: verification, settings, rules   | —     | —   | —       | —         | ✓     | router-level `authorize(ADMIN)`            |

Writes that change state also need a verified email (`requireVerifiedEmail`). Roles come from
the database on every request, not from the token (test "role escalation via token…").

## Controls and evidence

| Area                 | Control                                                                                          | Evidence                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Passwords            | bcrypt; same 401 for unknown email and wrong password; same 202 for forgot-password               | tests "an unknown email and a wrong password return the same 401…", "forgot-password returns the same 202…" |
| Sessions             | access token in memory only (`authStore.js`); refresh cookie HttpOnly, SameSite, path-scoped; rotation with reuse detection | `auth.sessions.test.js` cookie tests; `session.service.js` reuse handling                               |
| Cross-user access    | 404 for another user's session, organisation document, donation                                   | "deleting another user's session returns 404…", "other users get 404", donation owner tests              |
| CSRF                 | cookie-authenticated routes check `Origin` (`requireAllowedOrigin.js`); others use bearer tokens | Phase 1 tests                                                                                             |
| CORS                 | allowlist; credentials; headers `Content-Type`, `Authorization`, `Idempotency-Key`               | `http-baseline.test.js`                                                                                   |
| Injection            | Zod schemas, `sanitizeFilter`; operator objects refused                                           | "uses sanitizeFilter-safe queries…", "refuses state fields and operator objects on every write…"          |
| XSS                  | React escaping; **no** `dangerouslySetInnerHTML` or `innerHTML` in `client/src` (searched)        | Inspection                                                                                                |
| Uploads              | type from bytes, size/count/pixel limits, re-encoding, private storage                             | `PHASE-4-RELEASE-READINESS.md` §3                                                                          |
| Rate limits          | per-IP API, auth, per-account login, per-user upload and password change                          | `rateLimits` tests; donation 429 test                                                                     |
| Error leakage        | 500s return `INTERNAL_ERROR` without the message                                                  | "turns an unexpected error into 500 INTERNAL_ERROR without leaking its message"                           |
| Logs                 | pino redaction of secret keys to depth (`config/logger.js`); donation logs carry event + error name | logger tests; Inspection                                                                                  |
| Headers              | helmet on all responses                                                                          | `http-baseline.test.js`                                                                                   |

## Findings

No vulnerability requiring a code change was found. Residual items:

| ID | Pri | Finding                                                                                               | Status                 |
| -- | --- | ----------------------------------------------------------------------------------------------------- | ---------------------- |
| S1 | P1  | Cloudinary private delivery has never been tested against a real account                              | Implemented, unverified |
| S2 | P1  | No malware scanning of uploaded documents/photos (ClamAV is a Phase 11 item, ADR-0014)                | Not implemented         |
| S3 | P2  | Rule-activation approval reference is a free-text record; software cannot check it is genuine        | Accepted (ADR-0015)    |
| S4 | P2  | No penetration test or dependency-scanning service in CI beyond `npm audit`                           | Recommendation only    |
| S5 | P3  | Audit log is append-only by code convention, not enforced by database permissions                     | Recommendation: restrict the app's DB user in production |

## Supply chain (measured from `package-lock.json`)

`npm audit` and `npm audit --omit=dev`: 0 vulnerabilities (2026-12-22). 804 packages: MIT 652,
Apache-2.0 52, ISC 30, MPL-2.0 13, BSD-2-Clause 12, LGPL-3.0-or-later 10, BSD-3-Clause 9,
BlueOak-1.0.0 6, OFL-1.1 5 (fonts), others ≤ 3. For the owner (not legal advice):

- **LGPL-3.0-or-later (production):** `sharp`'s prebuilt `libvips` binaries
  (`@img/sharp-libvips-*`), loaded dynamically and unmodified. Needs a licence review before
  distributing the software beyond running it as a hosted service.
- **MPL-2.0 (development only):** `axe-core`, `lightningcss`.
- **No licence field in the lockfile:** `busboy`, `streamsearch` and the four private workspace
  packages.
- **Install scripts:** `bcrypt` (production, native binary), `mongodb-memory-server`
  (development, downloads MongoDB), `fsevents` (development, macOS only). CI installs with
  `npm ci` from the lockfile.

**Correction (2026-12-22, finding B2):** an earlier version of this report said 47 routes. A
route-by-route check against the code found 50: 49 under `/api/v1` plus `GET /api/health`.

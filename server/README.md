# AnnMitra API server

Express 5 + MongoDB (Mongoose). The authoritative contracts are
[docs/phases/PHASE-1.md](../docs/phases/PHASE-1.md) §5 (auth) and
[docs/phases/PHASE-3.md](../docs/phases/PHASE-3.md) §2 (profiles, organisations, admin); this
page is the working reference.
Decisions: [ADR-0003](../docs/decisions/0003-authentication-and-rbac.md),
[ADR-0013](../docs/decisions/0013-phase-1-authentication-refinements.md).

## Running

```sh
npm run dev -w server          # watch mode, reads ../.env
npm start -w server
npm test -w server             # Vitest; MongoDB runs in memory (replica set)
npm run seed:admin -w server   # create the first admin (see below)
```

Configuration comes from the repository-root `.env` (see [`.env.example`](../.env.example)).
Every variable is validated at startup and the server refuses to start on any problem.
MongoDB must be a replica set, because auth writes use transactions.

## Conventions

- `GET /api/health` is the Phase 0 health check and is outside the versioned API. It is
  never rate limited.
- Everything else is under `/api/v1`. JSON in and out, body limit 10 kB. Unknown body keys
  are stripped (so a client-sent `role` is ignored).
- CORS allows only the `CLIENT_ORIGIN` list, with credentials.
- Errors: `{ "error": { "code": "<CODE>", "details"?: [{ "path", "code" }] } }`. Clients
  translate codes; there are no server-side messages.
- `401` means a missing, invalid or expired credential. `403` is `FORBIDDEN`,
  `EMAIL_NOT_VERIFIED`, `ACCOUNT_SUSPENDED` or `ORIGIN_NOT_ALLOWED`. `429` is `RATE_LIMITED`.
- Not repeated in the table below: any `/api/v1` route can return `429 RATE_LIMITED` (with
  `Retry-After`) and `500 INTERNAL_ERROR` (also for a database error, never a 401); any route
  needing an access token can return `401 AUTH_REQUIRED` and `403 ACCOUNT_SUSPENDED`; an
  unknown path returns `404 NOT_FOUND`.
- `details[].code` values are the shared `VALIDATION_CODES` (list in
  [PHASE-1.md §5](../docs/phases/PHASE-1.md)).

## Authentication model

- **Access token:** a 15-minute HS256 JWT returned in JSON (`accessToken`, `expiresIn: 900`).
  Send it as `Authorization: Bearer <token>`. Keep it in memory only. On every request the
  server loads the session and the user, so logout, revocation, suspension and role changes
  apply immediately; the token's `role` claim is never trusted.
- **Refresh token:** an opaque random value in the `annmitra_rt` cookie: `HttpOnly`,
  `Path=/api/v1/auth`, no `Domain`, `SameSite` from `COOKIE_SAMESITE`, `Secure` from
  `COOKIE_SECURE`. Stored server-side only as a SHA-256 hash.
- **Lifetimes:** each refresh token lives `min(issued + 7 days, login + 30 days)`. After 30
  days the user must log in again. "Remember me" off gives a browser-session cookie; on gives
  a persistent cookie whose `Max-Age` equals the token's remaining lifetime.
- **Rotation and reuse:** every refresh replaces the token. Presenting an already-rotated
  token is treated as theft: every session of the user is revoked (`REFRESH_REUSED`). Clients
  must make refresh single-flight across tabs.
- **Origin check:** refresh, logout and change-password require an `Origin` header that
  exactly matches `CLIENT_ORIGIN`, otherwise `403 ORIGIN_NOT_ALLOWED`.

## Endpoints (`/api/v1/auth`)

| Method and path             | Auth                   | Request                                                           | Success                                                                                                           | Errors                                                                                                           |
| --------------------------- | ---------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `POST /register`            | none                   | `{ name, email, phone, password, role, partnerType?, language? }` | `202 { status: "verification_sent" }`, identical for an existing email                                            | 400 `VALIDATION_ERROR` (including `role: admin`), 429                                                            |
| `POST /verify-email`        | none                   | `{ token }`                                                       | `200 { status: "verified" }`                                                                                      | 400 `TOKEN_INVALID_OR_EXPIRED`, 429                                                                              |
| `POST /resend-verification` | none                   | `{ email }`                                                       | `202 { status: "verification_sent" }`, neutral                                                                    | 400, 429                                                                                                         |
| `POST /login`               | none                   | `{ email, password, rememberMe? = false }`                        | `200 { accessToken, expiresIn, user }` + refresh cookie                                                           | 400, 401 `INVALID_CREDENTIALS`, 403 `ACCOUNT_SUSPENDED`, 429                                                     |
| `POST /refresh`             | refresh cookie, Origin | none                                                              | `200 { accessToken, expiresIn, user }` + rotated cookie                                                           | 401 `REFRESH_INVALID` / `SESSION_EXPIRED` / `AUTH_REAUTH_REQUIRED` / `REFRESH_REUSED` (cookie cleared); 403; 429 |
| `POST /logout`              | refresh cookie, Origin | none                                                              | `204`, cookie cleared; idempotent                                                                                 | 403 `ORIGIN_NOT_ALLOWED`                                                                                         |
| `POST /logout-all`          | access                 | none                                                              | `204`, every session revoked, cookie cleared                                                                      | 401 `AUTH_REQUIRED`                                                                                              |
| `GET /me`                   | access                 | none                                                              | `200 { user }`                                                                                                    | 401, 403 `ACCOUNT_SUSPENDED`                                                                                     |
| `POST /change-password`     | access, Origin         | `{ currentPassword, newPassword }`                                | `200 { accessToken, expiresIn }` + cookie for a new session; every other session revoked                          | 400 `VALIDATION_ERROR` / `INVALID_CURRENT_PASSWORD` / `PASSWORD_UNCHANGED`, 401, 403, 429                        |
| `POST /forgot-password`     | none                   | `{ email }`                                                       | `202` with an empty body, neutral; an existing account gets a 30-minute reset link                                | 400, 429                                                                                                         |
| `POST /reset-password`      | none                   | `{ token, newPassword }`                                          | `204`; every session revoked                                                                                      | 400 `TOKEN_INVALID_OR_EXPIRED` / `VALIDATION_ERROR`, 429                                                         |
| `GET /sessions`             | access                 | none                                                              | `200 { sessions: [{ id, userAgent, createdAt, lastUsedAt, expiresAt, absoluteExpiresAt, persistent, current }] }` | 401                                                                                                              |
| `DELETE /sessions/:id`      | access                 | `id` = session id from the list                                   | `204`; cookie also cleared if it is the current session                                                           | 401, 404 `SESSION_NOT_FOUND` (also for another user's session)                                                   |

`user` is always `{ id, name, email, phone, role, partnerType, language, isEmailVerified,
standing }`; it never contains the password hash.

Change-password also deletes outstanding password-reset links. If two changes of the same
password race, the first to commit wins and the other returns `400 INVALID_CURRENT_PASSWORD`.
Client integration rules (single-flight refresh, retry, email-link handling) are in
[PHASE-1.md §10](../docs/phases/PHASE-1.md).

Email links point to the web client: `APP_BASE_URL/verify-email#token=…` (24 hours) and
`APP_BASE_URL/reset-password#token=…` (30 minutes). Both tokens are single-use.

## Rate limits

All use one window (`RATE_LIMIT_WINDOW_MINUTES`, default 15) and in-memory stores with
SHA-256-hashed keys. IPv6 clients are grouped per /56.

| Limit                                  | Default | Key                   | Applies to                                     |
| -------------------------------------- | ------- | --------------------- | ---------------------------------------------- |
| `RATE_LIMIT_API_PER_IP`                | 300     | IP                    | all of `/api/v1`                               |
| `RATE_LIMIT_AUTH_PER_IP`               | 100     | IP                    | register, login, verify, resend, forgot, reset |
| `RATE_LIMIT_LOGIN_PER_ACCOUNT`         | 5       | IP + normalised email | failed logins only                             |
| `RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT` | 3       | IP + normalised email | resend-verification and forgot-password        |
| `RATE_LIMIT_CHANGE_PASSWORD_PER_USER`  | 5       | user id               | change-password                                |

The stores are per process: run exactly one API instance in production (PHASE-1 §4), and set
`TRUST_PROXY` to match the real proxy chain.

## Profiles, organisations, verification and settings (Phase 3)

The full contract is [docs/phases/PHASE-3.md](../docs/phases/PHASE-3.md) §2; decisions are in
[ADR-0014](../docs/decisions/0014-phase-2-3-client-and-verification.md).

| Area          | Routes                                                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public config | `GET /config/public`                                                                                                                                                      |
| Profile       | `GET`, `PATCH /users/me`; volunteers: `/users/me/id-verification/documents[/:id]`, `…/submit`                                                                             |
| Organisation  | `GET`, `POST`, `PATCH /organizations/me`; `/organizations/me/documents[/:id]`; `POST /organizations/me/submit`                                                            |
| Admin         | `/admin/overview`; `/admin/organizations[/:id[/verification \| /documents/:documentId]]`; the same for `/admin/volunteers`; `GET /admin/config`, `PUT /admin/config/:key` |

Documents are stored by `src/config/storage.js`: Cloudinary (private `authenticated` raw
files, signed REST) when `CLOUDINARY_*` is set, which is required in production; otherwise
`.dev-uploads/` in development and memory in tests. Upload routes are limited per user by
`RATE_LIMIT_UPLOADS_PER_USER`. CORS allows `GET, POST, PUT, PATCH, DELETE` and exposes
`Retry-After` and `Content-Disposition`.

## Authorisation helpers for later phases

```js
router.get('/admin/thing', authenticate, authorize('admin'), handler);
router.post('/listings', authenticate, requireVerifiedEmail, authorize('donor'), handler);
```

`authenticate` sets `req.auth = { user, userId, role, sessionFamilyId, session }` from the
database. Route roles are the first layer; services must still check ownership.

## Admin seed

The admin role cannot be chosen at signup. Create the first admin with:

```sh
SEED_ADMIN_NAME=... SEED_ADMIN_EMAIL=... SEED_ADMIN_PHONE=+91... npm run seed:admin -w server
```

All four values are required except the password: if `SEED_ADMIN_PASSWORD` is not set, the
script asks for it with hidden input. The password must meet the signup policy (8 characters
to 72 bytes). `SEED_ADMIN_PHONE` is mandatory and validated like a signup phone; the script
never invents one (PHASE-1 §7).

The script is idempotent: if any admin exists it changes nothing, and it refuses an email
that already belongs to another account. It is also safe to run concurrently: every run writes
one lock document in the same transaction that creates the admin, so simultaneous runs, even
with different emails, create exactly one admin. The admin is created email-verified and the
action is audited (`admin.seeded`).

Exit codes: `0` when the admin was created or one already exists; `1` for invalid input, an
email owned by another account, a missing password with no terminal, an invalid server
environment, or a database error. Output never includes the password, email or phone.

## Donations and food-safety rules (Phase 4)

`/api/v1/donations` (post, `mine`, read, cancel, photo) and `/api/v1/food-safety-rules` (plus
`/api/v1/admin/food-safety-rules`) are documented in `docs/phases/PHASE-4.md`. Donation routes
are mounted, but every post is refused (`DECLARATION_VERSION_INVALID`) until a declaration is
approved and a cited rule is active (ADR-0015).

## Audit log

Security events are appended to `AuditLog` (register, email verified, login success and
failure, refresh reuse, logout-all, session revoked, password changed and reset, admin
seeded). Entries never contain passwords, hashes or tokens, and cannot be updated or deleted
through Mongoose.

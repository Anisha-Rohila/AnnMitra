# Phase 1: Authentication, RBAC, sessions, AuditLog, rate limits

Status: **Approved (2026-12-20).** Milestones 1.0–1.11 are approved, including the review
fixes and the final engineering review (§9 "Final review additions", §10). No decision is
pending.
Scope source: [REQUIREMENTS.md](../REQUIREMENTS.md) §1, §10 and [ARCHITECTURE.md](../ARCHITECTURE.md) §2, §8, §9, §13.
Decisions: [ADR-0003](../decisions/0003-authentication-and-rbac.md), refined by
[ADR-0013](../decisions/0013-phase-1-authentication-refinements.md).

Each requirement is stated once, in the section that owns it. Other sections refer to it by
number.

---

## 1. Scope

**In scope (backend only):**

- Registration for donor, NGO, volunteer and partner. Admin can never be set by signup.
- Email verification, and login with email and password.
- Access and refresh tokens, refresh rotation with reuse detection, and session lifetimes (§5.1).
- Logout, logout-all, listing and revoking your own sessions.
- Forgot/reset password and authenticated change-password.
- `authenticate`, `authorize(...roles)` and `requireVerifiedEmail` middleware.
- An append-only AuditLog base.
- Rate limits.
- An idempotent `seedAdmin` script.

**Out of scope:**

- All frontend screens (Phase 2).
- Domain modules from Phase 3 onward. This includes organisations and document verification (Phase 3) and Socket.IO with its handshake authentication (Phase 5, ADR-0003). The Phase 5 handshake reuses the Phase 1 token verifier and session check.
- Phone verification, phone login and SMS OTP (D12, D15). ARCHITECTURE §2 still requires phone verification for donors and volunteers in a later phase.
- RBAC demo endpoints in production. Authorisation fixture routes exist only in tests.

## 2. Final decisions

`ARCHITECTURE.md` §8 and §9 summarise these decisions. Where wording differs, this document
and ADR-0013 are authoritative.

| #   | Decision                                                                                                                                                                                                              | Detail                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| D1  | Refresh tokens have a 7-day sliding lifetime and a 30-day absolute maximum per login. After the absolute limit, the user logs in again.                                                                               | ADR-0013 §1, §5.1      |
| D2  | `GET /api/health` stays exactly as in Phase 0. All new routes are under `/api/v1`.                                                                                                                                    | ADR-0013 §2            |
| D3  | Change-password requires the current password, revokes **all** sessions, and opens a new session for the current device.                                                                                              | ADR-0013 §3            |
| D4  | Rate limits: per IP + normalised email for login (failures only), plus IP-wide auth limits. All are configurable. The in-memory store is single-instance only.                                                        | ADR-0013 §4, §4 below  |
| D5  | Password: 8 characters to 72 UTF-8 bytes. On change it must differ from the current one.                                                                                                                              | ADR-0013 §5            |
| D6  | The access JWT (HS256 only) carries `sid`. `authenticate` loads the session and user on every request.                                                                                                                | ADR-0013 §6            |
| D7  | Refresh tokens are 256-bit random values, stored as SHA-256 hashes and rotated in a transaction. Reuse of a rotated token revokes all sessions.                                                                       | ADR-0003               |
| D8  | Register returns the same neutral `202` for a new or a duplicate email. The owner of an existing email gets a notice email.                                                                                           | §5                     |
| D9  | Unverified users can log in. `requireVerifiedEmail` guards sensitive routes as later phases add them.                                                                                                                 | §5                     |
| D10 | Email goes through Nodemailer over SMTP. Without SMTP, development writes `.eml` files to `.dev-mail/` and tests use an in-memory outbox. Production refuses to start without SMTP settings. Tokens are never logged. | §7                     |
| D11 | Phone is collected and validated as an Indian E.164 number. It is not unique and not used for login.                                                                                                                  | §6                     |
| D12 | Login uses email and password only.                                                                                                                                                                                   | ADR-0013 §8 (approved) |
| D13 | "Remember me" selects a browser-session or persistent refresh cookie. The server-side limits are identical.                                                                                                           | ADR-0013 §9, §5.1      |
| D14 | The client never supplies a role. Authorisation always uses the role stored in the database.                                                                                                                          | ADR-0013 §10           |
| D15 | The phone one-time-code option is hidden until an SMS provider exists.                                                                                                                                                | ADR-0013 §11           |

## 3. Consistency check against existing documents

| Existing source      | Says                                                                                                         | Resolution                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| ADR-0003             | Refresh rotated on every use; reuse ⇒ revoke all                                                             | Preserved. D1 adds the lifetimes, which were undefined.                                                          |
| ADR-0003             | Cookie is `Secure` and `SameSite`                                                                            | Preserved in production. Refined for local HTTP and given a fixed SameSite policy (ADR-0013 §7, §5.1).           |
| ADR-0003             | bcrypt cost 12                                                                                               | Preserved. A lower cost is allowed only when `NODE_ENV=test` (ADR-0013 §7).                                      |
| ADR-0003             | Two-layer authorisation: route `authorize(...roles)` + service ownership checks                              | Preserved. The role comes from the database (D14). Ownership is enforced on session revocation.                  |
| ADR-0003             | Socket.IO authenticates with the access JWT                                                                  | Deferred to Phase 5 (§1).                                                                                        |
| ADR-0003             | Required tests: token reuse, role escalation, ownership, admin self-signup                                   | All four are in §9.                                                                                              |
| ADR-0009             | Only published locales are used (initially `en`)                                                             | Preserved. `User.language` is a stored preference; emails use only published locales (§6).                       |
| ADR-0012             | Later-phase features are not shown; pilot on a campus                                                        | Preserved. The phone OTP option is hidden (D15). The IP-wide limit is sized for campus NAT (§7).                 |
| ADR-0001             | Backend libraries                                                                                            | Preserved. `cookie-parser` is the only addition, installed in milestone 1.2 after approval.                      |
| ARCHITECTURE §8      | `Session { user, refreshTokenHash, userAgent, expiresAt (TTL), revokedAt }`; no model for email/reset tokens | Amended. The full Session and new AuthToken definitions are in §6. ARCHITECTURE §8 was updated in milestone 1.0. |
| ARCHITECTURE §9      | Rate limits (strict on auth/OTP); logs without personal data                                                 | Preserved and made concrete (D4, §4).                                                                            |
| ARCHITECTURE §13     | Phase 0 "health endpoint" (no path)                                                                          | `/api/health` kept (D2).                                                                                         |
| REQUIREMENTS §1, §10 | Admin only by seed script; no fake data or non-functional controls                                           | Preserved. Signup excludes `admin`. No demo endpoints.                                                           |
| Login UI reference   | "Phone or email", "Remember me", role cards, phone OTP                                                       | Resolved in §3.1.                                                                                                |

No other conflicts were found with ADR-0001 to ADR-0012.

### 3.1 Login UI reference (approved 2026-12-20)

`docs/Warm Saffron Login@1x.png` implies backend behaviour. This table is the only place
that maps the screenshot to decisions.

| Screenshot shows                  | Resolution                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| "Phone or email" field            | D12. In Phase 2 the field reads "Email". Phone login needs verified, unique phones and therefore a new ADR.                          |
| "Remember me"                     | D13. Behaviour is defined in §5.1.                                                                                                   |
| Donor / NGO / Volunteer cards     | D14. Copy and navigation hint only. The login request has no `role` field. After login the client routes by the account's real role. |
| "Get a one-time code on my phone" | D15. Hidden, not shown disabled (ADR-0012). No phone OTP endpoints exist.                                                            |

## 4. Security implications

- **Session theft:** a stolen refresh token works only until the legitimate client next refreshes. Its next use is then detected as reuse, and every session is revoked. In any case it stops working at the limits in §5.1.
- **Immediate revocation:** with D6, logout, password change, reuse detection, suspension and role changes take effect on the next request. The cost is about two indexed reads per request.
- **Password change (D3):** an access token alone cannot change the password, because the current password is required and guessing is rate-limited per user. Once the owner changes a stolen password, the attacker's sessions end.
- **CSRF:** the refresh cookie is the only cookie. It is scoped and restricted as in §5.1. Refresh, logout and change-password also require an allowed `Origin`. The access token travels only in the `Authorization` header.
- **Enumeration:** register, resend-verification and forgot-password always return a neutral `202`. Login returns one error code for an unknown email or a wrong password, with equal timing (dummy bcrypt compare). Session ids of other users return 404.
- **Role escalation:** the role never comes from the client (D14). Signup rejects `admin`. The JWT `role` claim is never used for authorisation. JWT verification accepts only HS256.
- **Suspended accounts:** login, refresh and every authenticated request return 403 `ACCOUNT_SUSPENDED`. Refresh also revokes the session.
- **Token storage:** refresh, verification and reset tokens are stored only as SHA-256 hashes. Verification and reset tokens are single-use: they are consumed by an atomic conditional update and removed by TTL.
- **Secrets and personal data:** `JWT_ACCESS_SECRET` must be at least 32 bytes. pino redacts, at any depth up to four levels, `password`, `currentPassword`, `newPassword`, `token`, `accessToken`, `refreshToken`, `authorization`, `cookie`, `set-cookie`, `mongodbUri`, `jwtAccessSecret` and `pass`; unexpected errors are logged by name, code and stack frames only, never their message. Rate-limit keys are hashed. AuditLog never stores passwords, hashes or tokens.
- **Deployment requirements (production):**
  - `TRUST_PROXY` must match the real proxy chain. If it does not, every user shares one IP, or attackers can spoof `X-Forwarded-For`.
  - The client and API must be served from the **same site** (same registrable domain, or one origin behind a reverse proxy), because the cookie policy in §5.1 does not allow cross-site cookies.
  - Exactly one API instance runs while rate limits use the in-memory store.
- **Accepted residual risks:**
  - Credential stuffing spread across many IPs is slowed only by per-account limits. Account lockout is deliberately not used, because anyone could use it to lock a victim out.
  - Two concurrent refreshes with the same token look like reuse and revoke every session. The Phase 2 client prevents this with single-flight refresh.
  - A browser that restores its previous session may keep a session cookie after closing (§5.1).
  - Email delivery is best effort and at most once. Emails are sent after the response, with no durable queue and no retry. A failed send is logged (fixed fields only) and dropped. At shutdown, pending emails get up to 5 s; any still pending, or lost to a crash, are dropped. A `202` never confirms delivery; users recover with resend-verification (and forgot-password). A durable outbox needs a later ADR. Approved 2026-12-20 (milestone 1.5).
  - In addition to the rate limits of milestone 1.9, a per-account email cooldown limits each of three separate kinds to one email per account per `RATE_LIMIT_WINDOW_MINUTES`:
    1. `duplicate_notice`: the notice sent when someone registers with an existing email (milestone 1.5, unchanged);
    2. `verification_resend`: resend-verification (milestone 1.5, unchanged);
    3. `password_reset`: forgot-password (milestone 1.8). A suppressed forgot-password issues no new token, and an earlier reset link keeps working.

    The kinds are counted independently: using one never consumes another's allowance. Every response stays the same neutral `202`, whether the account exists or not, and whether an email was sent or suppressed. The cooldown is in memory and per process: a restart resets it, and it is not shared between instances. It holds at most 10,000 accounts and fails closed when full: no new emails until entries expire, while the response stays the same `202`. Approved 2026-12-20 (milestone 1.5).

  - Response timing of resend-verification and forgot-password can differ between an existing and an unknown email, because only an existing account gets a token written before the `202`. The response body and status are identical. Constant-time responses would need a queued token write. Documented residual risk (milestone 1.8), part of the final Phase 1 approval.
  - The email cooldown is reserved before the token is written. If the database fails at that point, the request returns 500 (only an existing account reaches that step) and that account gets no reset or resend email until the window ends. This needs a database failure, and the user can retry after the window.
  - Rate-limit validation runs before body validation, so a malformed body still counts against the IP and email limits. This is deliberate: an attacker cannot bypass a limit with malformed requests.
  - The AuditLog append-only guard (§6) is Mongoose middleware, so two paths bypass it: raw driver access through `AuditLog.collection`, and the per-call Mongoose option `{ middleware: false }`. Both are prohibited for AuditLog (§6). A database role without update or delete rights would close the gap and needs a later ADR. Approved 2026-12-20 (milestone 1.3).

## 5. API contracts

**Conventions**

- Base path `/api/v1`. Paths below are relative to it. `GET /api/health` is outside it and unchanged from Phase 0 (D2).
- JSON in and out; body limit 10 kB. Zod strips unknown keys; this is how a client-sent `role` on login is dropped (D14).
- Errors: `{ "error": { "code": "<CODE>", "details"?: [...] } }`, the Phase 0 format. The client translates codes.
- The access token is sent as `Authorization: Bearer <jwt>`.
- **401** means only "the access or refresh credential is missing, invalid or expired". The client may respond by refreshing or logging in. Every other refusal uses **400**, **403**, **404** or **429**, so a 401 never hides a different problem.
- **403** codes:
  - `FORBIDDEN`: wrong role;
  - `EMAIL_NOT_VERIFIED`: an unverified email on a guarded route;
  - `ACCOUNT_SUSPENDED`;
  - `ORIGIN_NOT_ALLOWED`.
- **Responses every route can give** (not repeated in the table):
  - any `/api/v1` route: 429 `RATE_LIMITED` with a `Retry-After` header (the general per-IP limit, §7), and 500 `INTERNAL_ERROR` for an unexpected failure, including a database error (never a 401);
  - any route marked "access": 401 `AUTH_REQUIRED` and 403 `ACCOUNT_SUSPENDED`;
  - an unknown path: 404 `NOT_FOUND`.
- **`details`** is a list of `{ path, code }`, one per invalid field (`path` is the field name, `""` for the whole body). `code` is one of the shared `VALIDATION_CODES`: `REQUIRED`, `INVALID_TYPE`, `NAME_INVALID`, `EMAIL_INVALID`, `PHONE_INVALID`, `PASSWORD_TOO_SHORT`, `PASSWORD_TOO_LONG`, `PASSWORD_INVALID_CHARACTER`, `PASSWORD_UNCHANGED`, `ROLE_INVALID`, `PARTNER_TYPE_INVALID`, `PARTNER_TYPE_REQUIRED`, `PARTNER_TYPE_NOT_ALLOWED`, `LANGUAGE_INVALID`, `TOKEN_INVALID` (a token longer than 512 characters; an empty one is `REQUIRED`). On change-password, `PASSWORD_UNCHANGED` alone is returned as the top-level code instead.

| Method and path                  | Auth                   | Request                                                                                                                                                       | Success                                                                                                           | Errors                                                                                                                                 |
| -------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register`            | none                   | `{ name, email, phone, password, role: donor\|ngo\|volunteer\|partner, partnerType?: animal_shelter\|compost (required iff partner), language?: en\|hi\|pa }` | `202 { status: "verification_sent" }`, the same for a duplicate email                                             | 400 `VALIDATION_ERROR` (including `role: admin`), 429                                                                                  |
| `POST /auth/verify-email`        | none                   | `{ token }`                                                                                                                                                   | `200 { status: "verified" }`                                                                                      | 400 `VALIDATION_ERROR`, `TOKEN_INVALID_OR_EXPIRED`; 429                                                                                |
| `POST /auth/resend-verification` | none                   | `{ email }`                                                                                                                                                   | `202 { status: "verification_sent" }`, the same whether or not the account exists                                 | 400 `VALIDATION_ERROR`; 429                                                                                                            |
| `POST /auth/login`               | none                   | `{ email, password, rememberMe?: boolean = false }`                                                                                                           | `200 { accessToken, expiresIn: 900, user }` + refresh cookie (§5.1)                                               | 400 `VALIDATION_ERROR`, 401 `INVALID_CREDENTIALS`, 403 `ACCOUNT_SUSPENDED`, 429                                                        |
| `POST /auth/refresh`             | refresh cookie, Origin | none                                                                                                                                                          | `200 { accessToken, expiresIn: 900, user }` + rotated cookie                                                      | 401 `REFRESH_INVALID`, `SESSION_EXPIRED`, `AUTH_REAUTH_REQUIRED`, `REFRESH_REUSED`; 403 `ACCOUNT_SUSPENDED`, `ORIGIN_NOT_ALLOWED`; 429 |
| `POST /auth/logout`              | refresh cookie, Origin | none                                                                                                                                                          | `204`; the current session is revoked if present and the cookie is cleared. Idempotent.                           | 403 `ORIGIN_NOT_ALLOWED`                                                                                                               |
| `POST /auth/logout-all`          | access                 | none                                                                                                                                                          | `204`; every session is revoked and the cookie is cleared                                                         | 401 `AUTH_REQUIRED`                                                                                                                    |
| `GET /auth/me`                   | access                 | none                                                                                                                                                          | `200 { user }`                                                                                                    | 401 `AUTH_REQUIRED`                                                                                                                    |
| `POST /auth/change-password`     | access, Origin         | `{ currentPassword, newPassword }`                                                                                                                            | `200 { accessToken, expiresIn: 900 }` + refresh cookie for the new session (§5.1)                                 | 400 `VALIDATION_ERROR`, `INVALID_CURRENT_PASSWORD`, `PASSWORD_UNCHANGED`; 401 `AUTH_REQUIRED`; 403 `ORIGIN_NOT_ALLOWED`; 429           |
| `POST /auth/forgot-password`     | none                   | `{ email }`                                                                                                                                                   | `202` with an empty body, the same whether or not the account exists                                              | 400 `VALIDATION_ERROR`; 429                                                                                                            |
| `POST /auth/reset-password`      | none                   | `{ token, newPassword }`                                                                                                                                      | `204`; every session is revoked                                                                                   | 400 `TOKEN_INVALID_OR_EXPIRED`, `VALIDATION_ERROR`; 429                                                                                |
| `GET /auth/sessions`             | access                 | none                                                                                                                                                          | `200 { sessions: [{ id, userAgent, createdAt, lastUsedAt, expiresAt, absoluteExpiresAt, persistent, current }] }` | 401 `AUTH_REQUIRED`                                                                                                                    |
| `DELETE /auth/sessions/:id`      | access                 | none (`id` = session family id)                                                                                                                               | `204`; that session is revoked. If it is the current session, the cookie is also cleared.                         | 401 `AUTH_REQUIRED`; 404 `SESSION_NOT_FOUND`, also for another user's session                                                          |

- **`user` object:** `{ id, name, email, phone, role, partnerType, language, isEmailVerified, standing }`. It never includes `passwordHash`.
- **Any refresh 401**, and the refresh 403 `ACCOUNT_SUSPENDED`, also clears the cookie. `REFRESH_REUSED` additionally revokes every session of the user. A refusal before the handler (403 `ORIGIN_NOT_ALLOWED`, 429) and a 500 leave the cookie untouched.

### 5.1 Refresh cookie and session lifetime

This section is the single definition of cookie attributes and expiry. ADR-0013 §1, §7 and
§9 record the decisions behind it.

**Server-side lifetime (identical for both "Remember me" choices)**

- Login creates a session family with `absoluteExpiresAt = loginTime + 30 days`. This never changes.
- Every issued refresh token gets `expiresAt = min(issuedAt + 7 days, absoluteExpiresAt)`.
- Refresh after `expiresAt` returns `SESSION_EXPIRED`. Refresh at or after `absoluteExpiresAt` returns `AUTH_REAUTH_REQUIRED`.

**Cookie attributes (fixed)**

| Attribute  | Value                                                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Name       | `annmitra_rt`                                                                                                                             |
| `HttpOnly` | always                                                                                                                                    |
| `Path`     | `/api/v1/auth`                                                                                                                            |
| `Domain`   | not set (host-only cookie)                                                                                                                |
| `Secure`   | always in production; may be turned off only in development and test (`COOKIE_SECURE=false`, §7)                                          |
| `SameSite` | `Lax` by default; `Strict` is the only other permitted value (`COOKIE_SAMESITE`, §7). `None` is rejected at startup in every environment. |

**"Remember me"**

| Behaviour                              | `rememberMe: false` (default)                      | `rememberMe: true`                                                                                                                     |
| -------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Cookie kind                            | Browser-session cookie: no `Max-Age`, no `Expires` | Persistent cookie                                                                                                                      |
| Cookie expiry                          | When the browser session ends                      | `Max-Age` = the token's **remaining server-side lifetime**, `expiresAt − now` in whole seconds (rounded down); `Expires` = `expiresAt` |
| Upper bound                            | Server rejects the token after `expiresAt`         | `Max-Age` ≤ 7 days, and never beyond `absoluteExpiresAt`                                                                               |
| On refresh / change-password           | Stays a session cookie                             | Reissued with a recalculated `Max-Age`                                                                                                 |
| On logout, revocation, any refresh 401 | Cleared                                            | Cleared                                                                                                                                |

- **Examples (persistent):**
  - At login, `Max-Age` is 604 800 s (7 days).
  - After a refresh on day 25 of the session, `Max-Age` is 432 000 s (5 days, to the absolute limit).
- **Storage of the choice:** it is stored on the session family as `Session.persistent`. Refresh and change-password reuse it, and the client does not resend it.
- **Session cookies may outlive the browser:** browsers that restore the previous session can keep a browser-session cookie. An unchecked box therefore means "not deliberately kept". The server-side limits always apply.
- **Access token:** the 15-minute access token is never stored in a cookie.

## 6. Models

| Model         | Fields                                                                                                                                                                                                                                                                                                                                                                                                 | Indexes                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **User**      | `name`, `email` (normalised), `phone` (E.164, not unique), `passwordHash`, `role` (donor / ngo / volunteer / partner / admin), `partnerType?`, `language` (`en` / `hi` / `pa`), `isEmailVerified`, `standing` (`active` / `suspended`), `passwordChangedAt`, timestamps. Later-phase fields are added in their phases.                                                                                 | `email` unique; `role + standing`                                                                      |
| **Session**   | One document per refresh token: `user`, `familyId`, `tokenHash`, `persistent`, `expiresAt` (sliding), `absoluteExpiresAt` (same for the whole family), `rotatedAt?`, `replacedBy?`, `revokedAt?`, `revokedReason?` (`logout` / `logout_all` / `session_revoked` / `reuse_detected` / `password_changed` / `password_reset` / `account_suspended`), `lastUsedAt`, `userAgent`, `createdIp`, timestamps. | `tokenHash` unique; `familyId + rotatedAt + revokedAt`; `user + revokedAt`; TTL on `absoluteExpiresAt` |
| **AuthToken** | `user`, `purpose` (`email_verification` / `password_reset`), `tokenHash`, `expiresAt`, `consumedAt?`                                                                                                                                                                                                                                                                                                   | `tokenHash` unique; TTL on `expiresAt`; `user + purpose`                                               |
| **AuditLog**  | `actor?`, `action`, `entity`, `entityId`, `before?`, `after?`, `ip`, `createdAt`. Append-only: update and delete hooks throw.                                                                                                                                                                                                                                                                          | `entity + entityId`; `actor`; `action + createdAt`                                                     |

- **Session family:** the active session is the family's one document with no `rotatedAt` and no `revokedAt`. Rotated documents are kept until `absoluteExpiresAt` so that reuse is detected, then TTL removes the whole family.
- **`User.language`:** a stored preference. Emails use only published locales (ADR-0009, initially `en`).
- **AuthToken lifetimes:** email verification 24 h, password reset 30 min. Issuing a new token invalidates earlier unconsumed tokens of the same purpose. A successful password change also deletes the user's unconsumed password-reset tokens (ADR-0013 §3). Reset-password checks that the token is usable before hashing the new password, so unknown or expired tokens cost no bcrypt work; the atomic consume in the transaction stays the authority.
- **Change-password concurrency:** the new hash is stored only if the stored hash is unchanged since the current password was checked. Of two concurrent changes, the second to commit fails with 400 `INVALID_CURRENT_PASSWORD` and changes nothing (ADR-0013 §3).
- **AuditLog writes:**
  - Only the audit service (milestone 1.4) creates entries. It sanitises `before` and `after`, and rejects any password, password hash, token or token hash at any depth.
  - **Prohibited for AuditLog:** raw collection access (`AuditLog.collection`, or the driver collection by name) and the `{ middleware: false }` option on any operation. Both skip the append-only guard (§4, accepted residual risk). Code review enforces this.
  - The only exception is test set-up code that clears the test database.
- **Admin seed lock:** the `adminseedlocks` collection holds one document, `{ _id: "admin_seed", lastSeededAt }`. Every `seedAdmin` transaction writes it first, then checks for an existing admin and the email, then creates the admin. Concurrent seeds therefore conflict in MongoDB, and only one can create an admin, whatever emails they use and however many processes run them. The losers are retried and report that an admin exists. The lock is never deleted and does not prevent re-seeding if every admin is later removed. Only `seedAdmin` creates admins in Phase 1.
- **Audited actions:** register, email verified, login success, login failure (user id only when the account exists), reuse detected, logout-all, session revoked, password changed, password reset, admin seeded.

## 7. Configuration (new environment variables)

All variables are validated at startup. The server refuses to start on any violation.

| Variable                                                        | Default                                             | Rule                                                                                           |
| --------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`                                             | none                                                | Required; ≥ 32 bytes                                                                           |
| `CLIENT_ORIGIN`                                                 | `http://localhost:5173` (development and test only) | Comma-separated allowlist for CORS and the Origin check. Required in production; `https` only. |
| `APP_BASE_URL`                                                  | `http://localhost:5173` (development and test only) | Base for email links. Required in production; `https` only.                                    |
| `COOKIE_SECURE`                                                 | `true`                                              | `false` is permitted only when `NODE_ENV` is `development` or `test`                           |
| `COOKIE_SAMESITE`                                               | `lax`                                               | `lax` or `strict`. Any other value, including `none`, fails startup.                           |
| `TRUST_PROXY`                                                   | `false`                                             | Express `trust proxy` value (hop count or subnet list). Must match the deployment (§4).        |
| `BCRYPT_ROUNDS`                                                 | `12`                                                | A value other than 12 is permitted only when `NODE_ENV=test`                                   |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | none                                                | Required in production                                                                         |
| `RATE_LIMIT_WINDOW_MINUTES`                                     | `15`                                                | Positive integer; shared by all limiters                                                       |
| `RATE_LIMIT_LOGIN_PER_ACCOUNT`                                  | `5`                                                 | Failed logins per IP + normalised email                                                        |
| `RATE_LIMIT_AUTH_PER_IP`                                        | `100`                                               | Register, login, verify, resend, forgot and reset per IP. Sized for campus NAT.                |
| `RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT`                          | `3`                                                 | Resend-verification and forgot-password per IP + normalised email                              |
| `RATE_LIMIT_CHANGE_PASSWORD_PER_USER`                           | `5`                                                 | Change-password attempts per user id                                                           |
| `RATE_LIMIT_API_PER_IP`                                         | `300`                                               | All of `/api/v1` per IP, including refresh. Never applied to `/api/health`.                    |
| `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`    | none                                                | Read only by `seedAdmin`. If the password is absent, the script prompts.                       |
| `SEED_ADMIN_PHONE`                                              | none                                                | Read only by `seedAdmin`. **Mandatory**; validated with the signup phone schema (E.164).       |

**Decision (final, 2026-12-20, milestone 1.10):** `User.phone` stays required for every role,
admin included. `seedAdmin` therefore requires `SEED_ADMIN_PHONE` and validates it with the
shared phone schema, exactly as signup does. The script never invents or defaults a phone: a
missing or invalid value refuses seeding and changes nothing.

The session lifetimes (7 and 30 days) and the access-token lifetime (15 minutes) are constants
in `shared/`, not environment variables (ADR-0013 §1).

## 8. Milestones

Milestones 1.0 to 1.5 were reviewed one at a time. At the owner's request, 1.6 to 1.11 were delivered as one batch (2026-12-20), followed by review fixes and a final engineering review. CI must be green each time.

| #    | Milestone      | Delivers                                                                                                                                                                                                                                                                     |
| ---- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.0  | Docs           | Done: final approval; ADR-0013 set to Accepted; ARCHITECTURE §8 and §9 updated to match §6 and §4.                                                                                                                                                                           |
| 1.1  | Shared         | Roles, signup roles, partner types, error codes, password policy, email normaliser, lifetime constants, Zod auth schemas.                                                                                                                                                    |
| 1.2  | Baseline       | Approved dependencies installed; env additions and production guards; app-wide `helmet`; on `/api/v1` only: CORS, `cookie-parser`, JSON body limit, Origin check and router; `AppError`, error handler, `validate`, pino redaction. The `/api/health` handler is not edited. |
| 1.3  | Models         | User, Session, AuthToken and AuditLog with indexes, safe `toJSON` and the append-only guard.                                                                                                                                                                                 |
| 1.4  | Audit          | Audit service.                                                                                                                                                                                                                                                               |
| 1.5  | Registration   | Mailer; register; verify-email; resend-verification.                                                                                                                                                                                                                         |
| 1.6  | Login and RBAC | Login; `me`; `authenticate`; `authorize(...roles)`; `requireVerifiedEmail`; test-only fixture routes.                                                                                                                                                                        |
| 1.7  | Sessions       | Refresh rotation in a transaction (sliding and absolute expiry, reuse detection); logout; logout-all; list and revoke sessions.                                                                                                                                              |
| 1.8  | Passwords      | Forgot and reset password; change-password.                                                                                                                                                                                                                                  |
| 1.9  | Rate limits    | All limiters in §7, with hashed keys.                                                                                                                                                                                                                                        |
| 1.10 | Admin seed     | `seedAdmin`: idempotent, usable in production, enforces the password policy.                                                                                                                                                                                                 |
| 1.11 | Finish         | `.env.example`, API reference in `server/README.md`, `npm run check` and CI green.                                                                                                                                                                                           |

Each milestone ships the tests for its own items from §9.

## 9. Tests

Each behaviour has exactly one test entry. Unit tests use Vitest. Integration tests use
Supertest with mongodb-memory-server in replica-set mode, and fake timers for expiry.

**Shared and configuration (unit)**

- Password policy: 7 and 8 characters; 72 and 73 bytes, including multi-byte characters.
- Email normaliser: NFKC, trim and lower-case; `+tags` and dots preserved.
- Register schema rejects `admin`, and requires `partnerType` exactly when the role is partner.
- Login schema strips `role` and any other unknown key.
- Cookie maths: `expiresAt = min(issuedAt + 7 d, absoluteExpiresAt)`. Persistent `Max-Age = floor((expiresAt − now) / 1 s)`, checked at login, on day 25 (432 000 s) and one second before the absolute limit.
- **Env validator:**
  - production rejects `COOKIE_SECURE=false`, missing SMTP settings, a short secret, a non-https `CLIENT_ORIGIN`, and `BCRYPT_ROUNDS` ≠ 12;
  - every environment rejects `COOKIE_SAMESITE=none` and unknown values;
  - test accepts a low `BCRYPT_ROUNDS`;
  - rate-limit values must be positive integers.
- Log redaction removes every sensitive key.

**Health (integration)**

- The Phase 0 health tests pass unmodified.
- Requests beyond every rate limit still return 200, and the response sets no cookie.

**Registration and verification**

- A new email returns 202 and sends a verification email.
- A duplicate email returns the identical 202 and sends a notice email.
- `role: admin` returns 400 (admin self-signup).
- An injected `isEmailVerified` or `standing` is ignored.
- A verification token works once. Expired, reused and wrong-purpose tokens return 400.

**Login and cookie**

- An unknown email and a wrong password return the same 401 code.
- A suspended account returns 403.
- **Cookie attributes:** `HttpOnly`, `Path=/api/v1/auth`, no `Domain`, the configured `SameSite`, and `Secure` when enabled.
- **Remember me:**
  - `rememberMe: false` sets no `Max-Age` or `Expires`;
  - `rememberMe: true` sets `Max-Age` equal to `Session.expiresAt − now`, which is 604 800 s at login;
  - the stored session `expiresAt` and `absoluteExpiresAt` are identical for both choices.
- **Role escalation via login:** a body with `role: admin` is ignored; the response and later authorisation use the database role.

**Refresh and sessions**

- Rotation returns a new cookie, and the old token then fails.
- **Token reuse:** presenting a rotated token returns `REFRESH_REUSED` and revokes every session of the user.
- **Sliding limit:** a token unused for more than 7 days returns `SESSION_EXPIRED`.
- **Absolute limit:** daily refreshing stops at day 30 with `AUTH_REAUTH_REQUIRED`.
- **Persistent cookie:**
  - after rotation on day 25 the cookie has `Max-Age` 432 000 s and `Expires` equal to `absoluteExpiresAt`;
  - no issued `Max-Age` ever exceeds `expiresAt − now`.
- A session cookie stays a session cookie after rotation.
- Every refresh 401 clears the cookie.
- A user suspended after login gets 403 on refresh, and the session is revoked.
- A missing or foreign `Origin` returns 403 on refresh, logout and change-password.
- Logout revokes the current session and is idempotent. Logout-all revokes every session.
- **Ownership:** the session list contains only the caller's sessions. Deleting another user's session id returns 404, and that session stays active.

**Authentication middleware and RBAC**

- Access tokens with a revoked session, an expiry, a bad signature, `alg: none`, or any algorithm other than HS256 return 401.
- A user suspended after the token was issued gets 403.
- `authorize` allows the listed roles and returns 403 for others.
- **Role escalation via token:** a validly signed token whose `role` claim differs from the database is authorised by the database role. A role change applies on the next request.
- `requireVerifiedEmail` returns 403 `EMAIL_NOT_VERIFIED` for unverified users.

**Passwords**

- **Change-password:**
  - a wrong current password returns 400 `INVALID_CURRENT_PASSWORD` and nothing changes;
  - a weak or unchanged new password returns 400;
  - on success:
    - every old session fails, including the old refresh and access tokens on the current device;
    - the new tokens work;
    - the new family has a fresh 30-day absolute limit and keeps `persistent`;
    - the change is audited and a notification email is sent.
- **Reset password:** the token is single-use, every session is revoked, and the old password fails.

**Rate limits**

- Failed logins for one email from one IP return 429 at the configured limit. Successful logins are not counted.
- The same IP with a different email is still allowed until the IP-wide limit, and then returns 429.
- Email actions and change-password return 429 at their limits.
- Limits follow the environment values.
- The limiter store contains no raw email.

**AuditLog and seed**

- Each audited action writes exactly one entry without secrets. Update and delete throw.
- `seedAdmin` creates exactly one admin. A second run changes nothing, and a weak password is refused.

**Final review additions (2026-12-20)**

- **Rollback:** a failed audit write inside register, login, change-password, reset-password, logout-all, session revocation and refresh-reuse handling leaves no partial change (500 `INTERNAL_ERROR`, nothing committed, and a rolled-back reset token still works once).
- **Concurrency:** two changes of one password (one wins, one 400 `INVALID_CURRENT_PASSWORD`); two resets or two verifications with one token (one succeeds); concurrent forgot-password for one email (one token, one email); logout-all or session revocation racing a refresh (no active session remains); concurrent refreshes with one token (one rotates, one `REFRESH_REUSED`).
- **Admin seed across independent processes:** five separate Node processes seed at the same moment with different emails, both through `seedAdmin` and through the full command-line program; exactly one admin is created. Removing the lock makes this test fail.
- **Cross-user and forged tokens:** a validly signed token pairing one user's id with another user's session is rejected; a token for a deleted user is rejected; a refresh cookie alone cannot change a password.
- **Token lifecycle:** a reset token cannot verify an email; a password change invalidates outstanding reset links; an unknown reset token costs no bcrypt work.
- **Rate limits:** for every limiter, requests 1 to N pass and N + 1 returns 429 with `Retry-After`; access returns after the window; successful logins do not use up the login limit.
- **Indexes:** AuthToken clean-up by user and purpose uses an index.
- **Malformed and hostile input:** operator objects, arrays, strings and `null` as bodies; `__proto__` and `constructor` keys (no prototype pollution, no role change); a `text/plain` login (the form-post CSRF vector); JSON, over-long and empty refresh cookies; malformed `Authorization` headers; upper-case session ids.
- **Database failures:** a database error while authenticating, refreshing or logging in returns 500 `INTERNAL_ERROR`, never 401; refresh keeps the cookie and the session, so the same token works once the database is back.

## 10. Phase 2 integration requirements

Phase 1 is the API contract for the Phase 2 web client. Nothing here is implemented in
Phase 1; these are the rules the client must follow. No blocker was found. The Phase 2
implementation sequence, the contract audit and the open questions are in
[PHASE-2-PLAN.md](PHASE-2-PLAN.md).

- **Shared contract:** import validation schemas, roles and error codes from `@annmitra/shared`. Forms validate with the same Zod schemas as the server, and every error `code` maps to an i18n key. The server sends no human-readable messages.
- **Development set-up:** proxy `/api` from the Vite dev server to the API so requests are same-origin. Browsers send `Origin: http://localhost:5173`, which matches the default `CLIENT_ORIGIN`. Requests that rely on the refresh cookie must use `credentials: 'include'`. `COOKIE_SECURE=true` works on `http://localhost` in Chrome and Firefox; use `COOKIE_SECURE=false` in a development `.env` if another browser drops the cookie.
- **Access token:** keep it in memory only (never `localStorage` or `sessionStorage`). Send it as `Authorization: Bearer`. It lives `expiresIn` (900) seconds.
- **Start-up:** on page load, call `POST /auth/refresh`. A 200 returns the access token and the user; a 401 means signed out (the server has already cleared the cookie).
- **Single-flight refresh (required, ADR-0013):** at most one refresh may be in flight across all tabs. Within a tab, share one pending promise; across tabs, hold a Web Locks API lock (for example `navigator.locks.request('annmitra-refresh', …)`) around the call. Tabs share the cookie, so a tab that waited simply refreshes with the already-rotated cookie. Two parallel refreshes with one token are treated as theft and sign the user out everywhere.
- **Retry rule:** on 401 `AUTH_REQUIRED` from an API call, refresh once (single-flight) and retry the call once. Never retry a refresh.
- **Refresh outcomes:** `SESSION_EXPIRED` and `REFRESH_INVALID` go to the login screen; `AUTH_REAUTH_REQUIRED` asks for the password again without losing unsaved form data; `REFRESH_REUSED` explains that every session was ended for safety; 403 `ACCOUNT_SUSPENDED` shows the suspended state.
- **Protected routes and dashboards:** route by `user.role` from login or refresh (donor, ngo, volunteer, partner, admin). This is navigation only; the server authorises every request by the database role. Show a "verify your email" state for `isEmailVerified: false`, and handle 403 `EMAIL_NOT_VERIFIED` from later-phase routes.
- **Login screen:** email and password only (D12), "Remember me" sends `rememberMe` (D13), the role cards send nothing (D14), and the phone one-time code is hidden (D15).
- **Email links:** the routes `/verify-email` and `/reset-password` read the token from `location.hash` (`#token=…`), remove it with `history.replaceState`, and then call the API. The fragment never reaches a server or a `Referer`.
- **Neutral responses:** register and resend-verification return `202 { status: "verification_sent" }`; forgot-password returns an empty `202`. The UI must show the same message whether or not the account exists.
- **Password change:** the response carries a new access token and sets a new cookie; replace the in-memory token. Other devices are signed out.
- **Logout:** `POST /auth/logout` (cookie and `Origin`), then clear the in-memory token and user. `GET /auth/sessions` and `DELETE /auth/sessions/:id` back a "devices" screen; deleting the current session also clears the cookie.
- **Rate limits:** a 429 has code `RATE_LIMITED` and a `Retry-After` header. Browsers can read that header only on same-origin requests (development proxy, or a same-origin production deployment), because the CORS configuration exposes no extra headers. Otherwise show a generic "try again later" message. Exposing `Retry-After` through CORS is Phase 2 task P2-S1 ([PHASE-2-PLAN.md](PHASE-2-PLAN.md) §3) and needs approval.
- **Deployment:** the client and API must be served from the same site, with one API instance while rate limits are in memory (§4).

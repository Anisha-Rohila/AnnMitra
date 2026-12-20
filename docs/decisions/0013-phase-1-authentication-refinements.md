# ADR-0013: Phase 1 authentication refinements (sessions, API versioning, password change, rate limits)

- Status: **Accepted (2026-12-20)**. The project owner approved the full Phase 1 specification.
- Refines: [ADR-0003](0003-authentication-and-rbac.md) (it does not supersede it).
- Amends: ARCHITECTURE §8 (Session model, new AuthToken model) and §9 (security).
- Phase specification: [docs/phases/PHASE-1.md](../phases/PHASE-1.md).

## Context

ADR-0003 fixed the authentication model: bcrypt cost 12, 15-minute access JWT held in memory,
a hashed refresh token in an httpOnly/Secure/SameSite cookie that rotates on every use, and
revocation of every session when a rotated token is reused. It left the following open:

- how long a refresh token (and a login) lives;
- the API path layout;
- whether a signed-in user can change their password, and what happens to their sessions;
- how authentication rate limits are keyed;
- a minimum password policy;
- the login behaviour implied by the Phase 2 login reference: login identifier, "Remember me",
  role cards and phone code.

Nothing in REQUIREMENTS.md, ARCHITECTURE.md or ADR-0001 to ADR-0012 defines these values.
This ADR records them as **new decisions**, not as existing requirements.

## Decisions

### 1. Refresh-token lifetime: 7-day sliding, 30-day absolute

- Each login creates a **session family**. The family's `absoluteExpiresAt` is set to login time + 30 days and never changes.
- Each refresh token expires `min(issuedAt + 7 days, absoluteExpiresAt)`. A successful rotation issues a new token with a fresh 7-day window, still capped by the absolute limit.
- A session unused for 7 days expires.
- Once the 30-day absolute limit is reached, refresh fails with `AUTH_REAUTH_REQUIRED` and the cookie is cleared. The user must log in again with their password.
- The values are fixed constants in `shared/`, not environment variables. This avoids misconfiguration, such as an absolute limit shorter than the sliding window. Changing them needs a new ADR.
- ADR-0003 is unchanged on every other point: rotate on every use, store only a hash, and a reused rotated token revokes all of the user's sessions.

### 2. API paths: `/api/health` stays, application routes use `/api/v1`

- The Phase 0 endpoint `GET /api/health` keeps its exact path, handler, response body, status codes and tests. It is **not** versioned and not moved.
- All new application routes are mounted under `/api/v1` (auth routes under `/api/v1/auth`).
- Phase 1 middleware that could change health-check behaviour (CORS, cookie parsing, rate limiting, JSON body parsing) is mounted on `/api/v1` only. A load balancer can therefore never be rate-limited off the health check.
- `helmet` is applied app-wide. It only adds security response headers; the health status and body are unchanged.
- **Conflict resolved:** ARCHITECTURE.md specifies no path prefix. Phase 0 used `/api/health`. Versioning is new and applies only to new routes.

### 3. Authenticated password change

- Endpoint: `POST /api/v1/auth/change-password`. It requires a valid access token **and** the current password.
- The new password must pass the shared password policy (decision 5) and must differ from the current one.
- On success:
  - **every** session of the user is revoked, including the current family;
  - in the same transaction, a **brand-new session family** is created for the requesting device;
  - a new access token and a new refresh cookie are returned.
- The user stays signed in on the device they used. Every other device, and any stolen copy of the old refresh token or access token, stops working immediately. `authenticate` checks the session on every request (decision 6), so this takes effect at once.
- Why a new family instead of keeping the current one:
  - Keeping the old family would leave a possibly stolen refresh token for this device valid.
  - Re-verifying the password is a fresh authentication, so the new family gets a new 30-day absolute limit. This is the same as logging in again.
- A notification email ("your password was changed") is sent, and the change is audited.
- Clarifications from the Phase 1 final review (2026-12-20), consistent with the goals above:
  - Outstanding password-reset links are deleted in the same transaction, so a link requested before the change cannot undo it.
  - The new hash is stored only if the stored hash is still the one the current password was checked against. Of two concurrent changes, the second to commit fails with `INVALID_CURRENT_PASSWORD` instead of silently overwriting the first.
- Forgot/reset password (unauthenticated) still revokes **all** sessions. There is no current session to keep.

### 4. Rate limiting

- **Per-account login limit:** keyed by client IP + normalised email. Only failed attempts count.
- **IP-wide auth limit:** keyed by IP across all `/api/v1/auth` credential endpoints. It stops one IP from cycling through many email addresses.
- **Per-account email actions:** forgot-password and resend-verification are keyed by IP + normalised email.
- **Change password:** keyed by user id. This limits guessing of the current password from a stolen access token.
- **General API limit:** per IP on all of `/api/v1`. It does not apply to `/api/health`.
- **Email normalisation:** Unicode NFKC, trim, lower-case. Gmail dots and `+tags` are **not** stripped, because they are distinct addresses for account identity.
- **Keys are SHA-256 hashed** before they reach the limiter store, so raw emails are not kept in memory.
- **All limits and the window are configurable** through environment variables, which are validated at startup.
- **Client IP:** comes from `TRUST_PROXY` (an Express `trust proxy` setting). This must match the deployment, or every client appears to share one IP.
- **Shared networks:** the IP-wide default is set high enough for campus networks behind NAT (the CEC Landran pilot).
- **Documented limitation:** the in-memory store is per process. It is **not suitable for a multi-instance production deployment**: limits multiply by the number of instances and reset on restart. Production runs a single API instance until a shared store (for example MongoDB or Redis) is chosen in a later ADR.
- **No account lockout:** this is deliberate. Lockout would let anyone lock a victim out by sending wrong passwords. The accepted residual risk is credential stuffing spread across many IPs: per-account limits slow it, but IP-based limits cannot stop it.

### 5. Password policy

- At least 8 characters.
- At most 72 bytes in UTF-8, because bcrypt ignores anything longer.
- No composition rules.
- Defined once as a Zod schema in `shared/`, used by register, reset and change-password.

### 6. Session-bound access tokens

- The access JWT is signed with HS256. Verification accepts only HS256, so `alg: none` and
  algorithm confusion are rejected. It carries `sub` (user id), `sid` (session family id) and
  `role`. The `role` claim is only a hint; authorisation uses the role loaded from the database.
- `authenticate` loads the active session and the user by indexed primary keys on every request. This costs about two indexed reads per call.
- In exchange, revocation (logout, logout-all, password change, reuse detection, suspension) takes effect immediately rather than after up to 15 minutes.

### 7. Refinements of ADR-0003

- **Cookie `Secure`:** required in production. It may be disabled through `COOKIE_SECURE=false` only when `NODE_ENV` is `development` or `test` (local HTTP). Startup fails if production sets it to false.
- **bcrypt cost:** 12 everywhere except `NODE_ENV=test`, where `BCRYPT_ROUNDS` may lower it so tests run fast. The env validator rejects any other value outside test.
- **Cookie scope:** `Path=/api/v1/auth`, httpOnly, host-only (no `Domain`).
- **SameSite:** defaults to `Lax`; `Strict` is the only other permitted value. `None` is
  rejected at startup in every environment.
  - **Why:** cross-site cookies would need `None`, which weakens CSRF protection, and browsers
    increasingly block cross-site cookies anyway.
  - **Consequence:** production must serve the client and the API from the same site (one
    registrable domain, or one origin behind a reverse proxy). Changing this needs a new ADR.
- **Origin check:** refresh, logout and change-password check the `Origin` header against `CLIENT_ORIGIN`. This defends against CSRF in addition to SameSite.

### 8. Login identifier: email only

- Phase 1 logs in with email and password only.
- Phone login is deferred until phone verification exists. Verified phone numbers will then
  have to be unique, which needs a new ADR.
- **Conflict resolved:** the login reference screenshot labels the field "Phone or email".
  In Phase 2 the field reads "Email" until phone login exists.

### 9. "Remember me": session or persistent refresh cookie

- `rememberMe` is stored on the session family as `persistent`. It carries over through every
  rotation, and through the new family that a password change creates.
- **Unchecked (`persistent: false`):** a browser-session cookie with no `Max-Age` or
  `Expires`. The browser normally drops it when it closes.
- **Checked (`persistent: true`):** a persistent cookie. Each time the cookie is issued, its
  `Max-Age` equals the token's remaining server-side lifetime, `expiresAt − now`, where
  `expiresAt = min(issuedAt + 7 days, absoluteExpiresAt)`. It therefore never exceeds 7 days
  and never reaches past the 30-day absolute limit.
- **The server enforces the same limits for both:** 7-day sliding and 30-day absolute.
  The cookie type changes only how long the browser keeps it, never how long the server
  accepts it.
- Some browsers restore session cookies when they reopen with "continue where you left off".
  Unchecked "Remember me" therefore means "not deliberately kept". It does not guarantee that
  the user is signed out. Server-side limits still apply.

### 10. Role on the login screen is never trusted

- Role cards on the login screen are a UI hint only: they change copy and the default signup
  role.
- The login request schema has **no** `role` field. Zod strips one if it is sent, and it never
  affects the response or error.
- `authenticate` and `authorize(...roles)` always use the role loaded from the database on
  each request. Neither a request body nor a JWT claim can grant another role.
- Changing a user's role takes effect on that user's next request.

### 11. Phone one-time code hidden

- The "Get a one-time code on my phone" option is **hidden**, not shown disabled, until an SMS
  provider is chosen and implemented (ADR-0012: later-phase features are not shown). Phase 1
  has no phone OTP endpoints.

## Consequences

- **Session and AuthToken models:**
  - `Session` becomes one document per refresh token, grouped into families.
  - A new `AuthToken` model holds email-verification and password-reset tokens.
  - PHASE-1.md §6 is the single definition of both models. ARCHITECTURE §8 and §9 were updated to match in milestone 1.0.
- **Deployment:** the client and the API must be served from the same site (decision 7).
- **Auto-refresh:** users who are active every day are still asked for their password every 30 days. The Phase 2 client must handle `AUTH_REAUTH_REQUIRED` without losing unsaved form data.
- **Concurrent refreshes:** two refreshes racing with the same token look like reuse and revoke all sessions. This keeps reuse detection strict. The Phase 2 client must make refresh single-flight, sharing one refresh across tabs and requests.
- **Scaling:** horizontal scaling of the API is blocked on a shared rate-limit store.
- **New tests:** sliding and absolute expiry, persistent-cookie `Max-Age`, SameSite validation, password-change session handling, health-endpoint isolation, and composite rate-limit keys. PHASE-1.md §9 lists them.

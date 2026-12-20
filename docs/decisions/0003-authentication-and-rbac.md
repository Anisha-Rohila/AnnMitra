# ADR-0003: Authentication and role-based access control

- Status: Accepted (2026-12-20)

## Decision
- Passwords hashed with bcrypt (cost 12).
- Access JWT: 15-minute lifetime, held in client memory (never localStorage).
- Refresh token: httpOnly, Secure, SameSite cookie; stored hashed in `Session`;
  **rotated on every use**; reuse of a rotated token revokes all of the user's sessions.
- Email verification and password reset use single-use, hashed, expiring tokens.
- Five roles: donor, ngo, volunteer, partner (`animal_shelter` | `compost`), admin.
- Admins are created only by `scripts/seedAdmin`; public signup can never set `admin`.
- Authorization is two-layered:
  1. route-level `authorize(...roles)`;
  2. service-level ownership and state checks.
- Socket.IO connections authenticate with the access JWT during the handshake.

## Consequences
- Tests must cover: token reuse detection, role escalation attempts, ownership violations,
  and admin self-signup rejection.

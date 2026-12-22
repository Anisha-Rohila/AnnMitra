/**
 * Authentication constants shared by client and server.
 * Source of truth: docs/phases/PHASE-1.md and docs/decisions/0013-phase-1-authentication-refinements.md.
 * Lifetimes are fixed constants, not environment variables (ADR-0013 §1). Changing them needs a new ADR.
 */

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Every user role (REQUIREMENTS §1). @readonly */
export const ROLES = Object.freeze({
  DONOR: 'donor',
  NGO: 'ngo',
  VOLUNTEER: 'volunteer',
  PARTNER: 'partner',
  ADMIN: 'admin',
});

/** @readonly */
export const ALL_ROLES = Object.freeze(Object.values(ROLES));

/**
 * Roles a member of the public may choose at signup. `admin` is deliberately absent:
 * admins are created only by the seed script (REQUIREMENTS §1, ADR-0003).
 * @readonly
 */
export const SIGNUP_ROLES = Object.freeze([ROLES.DONOR, ROLES.NGO, ROLES.VOLUNTEER, ROLES.PARTNER]);

/** Partner subtypes (REQUIREMENTS §1). @readonly */
export const PARTNER_TYPES = Object.freeze({
  ANIMAL_SHELTER: 'animal_shelter',
  COMPOST: 'compost',
});

/** @readonly */
export const ALL_PARTNER_TYPES = Object.freeze(Object.values(PARTNER_TYPES));

/** Account standing (PHASE-1 §6). @readonly */
export const USER_STANDING = Object.freeze({
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
});

/** `AuthToken.purpose` values (PHASE-1 §6). @readonly */
export const AUTH_TOKEN_PURPOSE = Object.freeze({
  EMAIL_VERIFICATION: 'email_verification',
  PASSWORD_RESET: 'password_reset',
});

/** `Session.revokedReason` values (PHASE-1 §6). @readonly */
export const SESSION_REVOKED_REASON = Object.freeze({
  LOGOUT: 'logout',
  LOGOUT_ALL: 'logout_all',
  SESSION_REVOKED: 'session_revoked',
  REUSE_DETECTED: 'reuse_detected',
  PASSWORD_CHANGED: 'password_changed',
  PASSWORD_RESET: 'password_reset',
  ACCOUNT_SUSPENDED: 'account_suspended',
});

/** `status` values in successful auth responses (PHASE-1 §5). @readonly */
export const AUTH_RESPONSE_STATUS = Object.freeze({
  VERIFICATION_SENT: 'verification_sent',
  VERIFIED: 'verified',
});

/** Access JWT lifetime: 15 minutes (ADR-0003). Returned to clients as `expiresIn`. */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/** The only accepted access-JWT algorithm (ADR-0013 §6). */
export const ACCESS_TOKEN_ALGORITHM = 'HS256';

/** Refresh-token sliding lifetime: 7 days from issue (ADR-0013 §1). */
export const REFRESH_SLIDING_TTL_MS = 7 * DAY_MS;

/** Session-family absolute lifetime: 30 days from login (ADR-0013 §1). */
export const REFRESH_ABSOLUTE_TTL_MS = 30 * DAY_MS;

/** Refresh, verification and reset tokens are 256-bit random values (PHASE-1 D7). */
export const RANDOM_TOKEN_BYTES = 32;

/** Email-verification token lifetime: 24 hours (PHASE-1 §6). */
export const EMAIL_VERIFICATION_TTL_MS = 24 * HOUR_MS;

/** Password-reset token lifetime: 30 minutes (PHASE-1 §6). */
export const PASSWORD_RESET_TTL_MS = 30 * MINUTE_MS;

/** Versioned API prefix (ADR-0013 §2). `/api/health` stays outside it. */
export const API_V1_PREFIX = '/api/v1';

/** Refresh cookie (PHASE-1 §5.1). */
export const REFRESH_COOKIE_NAME = 'annmitra_rt';
export const REFRESH_COOKIE_PATH = `${API_V1_PREFIX}/auth`;

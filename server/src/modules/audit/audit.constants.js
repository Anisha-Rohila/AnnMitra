/**
 * Audited actions (PHASE-1 §6, decision A1). Server-only: the client never needs them.
 * Each flow records its own actions through `recordAudit` (Phase 1 milestones 1.5 to 1.10,
 * Phase 3 profiles, organisations, verification and settings).
 * @readonly
 */
export const AUDIT_ACTIONS = Object.freeze({
  USER_REGISTERED: 'user.registered',
  USER_EMAIL_VERIFIED: 'user.email_verified',
  LOGIN_SUCCEEDED: 'auth.login_succeeded',
  LOGIN_FAILED: 'auth.login_failed',
  REFRESH_REUSE_DETECTED: 'auth.refresh_reuse_detected',
  LOGOUT_ALL: 'auth.logout_all',
  SESSION_REVOKED: 'auth.session_revoked',
  PASSWORD_CHANGED: 'auth.password_changed',
  PASSWORD_RESET: 'auth.password_reset',
  ADMIN_SEEDED: 'admin.seeded',
  // Phase 3 (PHASE-3 §8). Entries hold field names and states, never field values.
  PROFILE_UPDATED: 'user.profile_updated',
  ORGANIZATION_CREATED: 'organization.created',
  ORGANIZATION_UPDATED: 'organization.updated',
  DOCUMENT_ADDED: 'verification.document_added',
  DOCUMENT_REMOVED: 'verification.document_removed',
  VERIFICATION_SUBMITTED: 'verification.submitted',
  VERIFICATION_RESET: 'verification.reset',
  VERIFICATION_APPROVED: 'verification.approved',
  VERIFICATION_REJECTED: 'verification.rejected',
  CONFIG_UPDATED: 'system_config.updated',
  // Phase 4 (PHASE-4 §9, ADR-0015 D16). Entries hold ids, versions and the approval reference.
  FOOD_SAFETY_RULE_CREATED: 'food_safety_rule.created',
  FOOD_SAFETY_RULE_VERSIONED: 'food_safety_rule.versioned',
  FOOD_SAFETY_RULE_ACTIVATED: 'food_safety_rule.activated',
  FOOD_SAFETY_RULE_DEACTIVATED: 'food_safety_rule.deactivated',
  // Phase 4 (PHASE-4 §9). Ids, counts and states only: never address, notes, names or photos.
  // `donation.expired` is not here: it has no request and needs ADR-0015 D17.
  DONATION_CREATED: 'donation.created',
  DONATION_CANCELLED: 'donation.cancelled',
});

/** @readonly */
export const AUDIT_ENTITIES = Object.freeze({
  USER: 'user',
  SESSION: 'session',
  ORGANIZATION: 'organization',
  SYSTEM_CONFIG: 'system_config',
  FOOD_SAFETY_RULE: 'food_safety_rule',
  DONATION: 'donation',
});

/**
 * Sentinel `entityId` (decision A3). Used **exclusively** for `auth.login_failed` when no
 * account exists for the submitted email. The submitted email and credentials are never
 * stored, so the entry holds no personal data. `recordAudit` refuses this value for any
 * other action, for a non-user entity, and when an actor is given.
 */
export const AUDIT_UNKNOWN_ENTITY_ID = 'unknown';

/**
 * `ip` for `admin.seeded` only, because the `seedAdmin` script runs without an HTTP request
 * (decision A4). `recordAudit` refuses it for every other action, which must give a valid
 * IPv4 or IPv6 address.
 */
export const AUDIT_SYSTEM_IP = 'system';

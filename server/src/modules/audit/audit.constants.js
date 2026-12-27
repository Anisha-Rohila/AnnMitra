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
  DONATION_CREATED: 'donation.created',
  DONATION_CANCELLED: 'donation.cancelled',
  // Written by automatic expiry, which has no request (ADR-0015 D17).
  DONATION_EXPIRED: 'donation.expired',
  // Phase 5 (ADR-0016 §9). Ids, states, reasons and rule versions only; never decline notes.
  // System actions (no request, decision 5): offer created, offer timed out, human tier
  // exhausted, safety re-check failed in the allocator.
  OFFER_CREATED: 'offer.created',
  OFFER_EXPIRED: 'offer.expired',
  DONATION_UNALLOCATED: 'donation.unallocated',
  // Also written by an accept request, with that user and IP (decision 17).
  DONATION_RECHECK_FAILED: 'donation.recheck_failed',
  // User actions: real actor and request IP.
  OFFER_ACCEPTED: 'offer.accepted',
  OFFER_DECLINED: 'offer.declined',
  DONATION_RELISTED: 'donation.relisted',
});

/** @readonly */
export const AUDIT_ENTITIES = Object.freeze({
  USER: 'user',
  SESSION: 'session',
  ORGANIZATION: 'organization',
  SYSTEM_CONFIG: 'system_config',
  FOOD_SAFETY_RULE: 'food_safety_rule',
  DONATION: 'donation',
  OFFER: 'offer',
});

/**
 * Sentinel `entityId` (decision A3). Used **exclusively** for `auth.login_failed` when no
 * account exists for the submitted email. The submitted email and credentials are never
 * stored, so the entry holds no personal data. `recordAudit` refuses this value for any
 * other action, for a non-user entity, and when an actor is given.
 */
export const AUDIT_UNKNOWN_ENTITY_ID = 'unknown';

/**
 * `ip` for writes that run without an HTTP request (decision A4, ADR-0015 D17). Allowed only
 * for `AUDIT_SYSTEM_IP_ACTIONS` and only with no actor; `recordAudit` refuses it for every
 * other action, which must give a valid IPv4 or IPv6 address.
 */
export const AUDIT_SYSTEM_IP = 'system';

/**
 * The only actions that may use `AUDIT_SYSTEM_IP` (ADR-0015 D17, Option A): exactly
 * D17's three and the four approved in ADR-0016 decision 5 — seven. A frozen array, because a frozen `Set` can still be added to.
 * @readonly
 */
export const AUDIT_SYSTEM_IP_ACTIONS = Object.freeze([
  AUDIT_ACTIONS.ADMIN_SEEDED,
  AUDIT_ACTIONS.DONATION_EXPIRED,
  AUDIT_ACTIONS.FOOD_SAFETY_RULE_CREATED,
  AUDIT_ACTIONS.OFFER_CREATED,
  AUDIT_ACTIONS.OFFER_EXPIRED,
  AUDIT_ACTIONS.DONATION_UNALLOCATED,
  AUDIT_ACTIONS.DONATION_RECHECK_FAILED,
]);

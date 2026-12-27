import { DONATION_LIMITS } from '../donations/constants.js';

/*
 * Phase 5 offers (ADR-0016 §5). Human (NGO) tier only (decision 1); volunteer offers are
 * Phase 6 (decision 18, P10).
 */

/** The only tier Phase 5 allocates to. @readonly */
export const OFFER_TIER = 'human';

/** @readonly */
export const OFFER_STATUS = Object.freeze({
  OPEN: 'open',
  ACCEPTED: 'accepted',
  DECLINED: 'declined',
  EXPIRED: 'expired',
  WITHDRAWN: 'withdrawn',
  CLOSED_SAFETY_REVIEW: 'closed_safety_review',
});
export const ALL_OFFER_STATUSES = Object.freeze(Object.values(OFFER_STATUS));

/** Why an offer was `withdrawn` (ADR-0016 §5.1): neither involves the NGO. @readonly */
export const OFFER_CLOSED_REASON = Object.freeze({
  DONOR_CANCELLED: 'donor_cancelled',
  DONATION_EXPIRED: 'donation_expired',
});
export const ALL_OFFER_CLOSED_REASONS = Object.freeze(Object.values(OFFER_CLOSED_REASON));

/**
 * Offer statuses that permanently exclude the organisation from later rounds for the same
 * donation (decision 19). `closed_safety_review` is not one (decision 20).
 * @readonly
 */
export const EXCLUDING_OFFER_STATUSES = Object.freeze([
  OFFER_STATUS.DECLINED,
  OFFER_STATUS.EXPIRED,
]);

/** NGO decline reasons (decision 21). None changes routing. @readonly */
export const DECLINE_REASON = Object.freeze({
  EXCESS: 'excess',
  NO_CAPACITY: 'no_capacity',
  LOGISTICS: 'logistics',
  TIMING: 'timing',
  QUALITY_CONCERN: 'quality_concern',
  OTHER: 'other',
});
export const ALL_DECLINE_REASONS = Object.freeze(Object.values(DECLINE_REASON));

/** Reasons that need a note (decision 21). @readonly */
export const DECLINE_NOTE_REQUIRED_REASONS = Object.freeze([
  DECLINE_REASON.OTHER,
  DECLINE_REASON.QUALITY_CONCERN,
]);

/** @readonly */
export const OFFER_LIMITS = Object.freeze({
  // 500 characters (decision 21), the same limit as `DONATION_LIMITS.notesMax`.
  noteMax: DONATION_LIMITS.notesMax,
});

/** `donation.unallocated` reasons (ADR-0016 §5.6, decision 14). @readonly */
export const UNALLOCATED_REASON = Object.freeze({
  ATTEMPTS_EXHAUSTED: 'attempts_exhausted',
  NO_ELIGIBLE_NGO: 'no_eligible_ngo',
});

/** Where a safety re-check failure was detected (decision 17). @readonly */
export const RECHECK_TRIGGER = Object.freeze({
  ALLOCATION: 'allocation',
  OFFER_ACCEPT: 'offer_accept',
  // Owner decision 2026-12-27 (ADR-0016 L4): a timeout re-checks before recording a lapse.
  OFFER_TIMEOUT: 'offer_timeout',
});

/** Notification types (ADR-0016 §10). Payloads carry ids only (decision 8). @readonly */
export const NOTIFICATION_TYPE = Object.freeze({
  OFFER_RECEIVED: 'offer_received',
  OFFER_CLOSED: 'offer_closed',
  DONATION_ACCEPTED: 'donation_accepted',
  DONATION_UNALLOCATED: 'donation_unallocated',
  DONATION_REVIEW_REQUIRED: 'donation_review_required',
  DONATION_RELISTED: 'donation_relisted',
});
export const ALL_NOTIFICATION_TYPES = Object.freeze(Object.values(NOTIFICATION_TYPE));

/** Client polling interval (decision 7): 15 seconds. Socket.IO is deferred. */
export const POLL_INTERVAL_MS = 15_000;

/** Phase 5 fixed scoring inputs (decision 18). @readonly */
export const PHASE5_SCORING = Object.freeze({
  // P5: an NGO with no allocation history.
  neutralNeed: 0.5,
  // P7: R for every NGO until Phase 6 reliability data exists.
  fixedReliability: 0.5,
  // The window ARCHITECTURE §4.2 uses for "servings received".
  needWindowDays: 7,
});

/** Validation codes for Phase 5 bodies (codes equal their keys). @readonly */
export const OFFER_VALIDATION_CODES = Object.freeze({
  DECLINE_REASON_INVALID: 'DECLINE_REASON_INVALID',
  DECLINE_NOTE_REQUIRED: 'DECLINE_NOTE_REQUIRED',
});

/** Top-level Phase 5 error codes. @readonly */
export const OFFER_API_ERROR_CODES = Object.freeze({
  OFFER_STATE_CONFLICT: 'OFFER_STATE_CONFLICT',
  SAFETY_RECHECK_FAILED: 'SAFETY_RECHECK_FAILED',
});

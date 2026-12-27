import { DONATION_STATUS } from './constants.js';

/*
 * Donation state machine (PHASE-4 §5, ADR-0015 D7; Phase 5 rows from ADR-0016 §4). Cancelled and
 * expired are final.
 */

/** @readonly */
export const DONATION_TRANSITIONS = Object.freeze({
  [DONATION_STATUS.LISTED]: Object.freeze([
    DONATION_STATUS.CANCELLED,
    DONATION_STATUS.EXPIRED,
    DONATION_STATUS.ACCEPTED,
    DONATION_STATUS.REVIEW_REQUIRED,
    DONATION_STATUS.UNALLOCATED,
  ]),
  // Phase 5 (ADR-0016 §4). Relisting is admin only (decision 12); donor cancel from
  // review_required and unallocated (decision 15); expiry from every non-terminal state
  // (decisions 11 and 16). An accepted donation leaves only by expiry in Phase 5 (decision 22).
  [DONATION_STATUS.REVIEW_REQUIRED]: Object.freeze([
    DONATION_STATUS.LISTED,
    DONATION_STATUS.CANCELLED,
    DONATION_STATUS.EXPIRED,
  ]),
  [DONATION_STATUS.UNALLOCATED]: Object.freeze([
    DONATION_STATUS.CANCELLED,
    DONATION_STATUS.EXPIRED,
  ]),
  [DONATION_STATUS.ACCEPTED]: Object.freeze([DONATION_STATUS.EXPIRED]),
  [DONATION_STATUS.CANCELLED]: Object.freeze([]),
  [DONATION_STATUS.EXPIRED]: Object.freeze([]),
});

/**
 * @param {unknown} from
 * @param {unknown} to
 */
export function canTransition(from, to) {
  return (
    typeof from === 'string' &&
    Object.hasOwn(DONATION_TRANSITIONS, from) &&
    DONATION_TRANSITIONS[from].includes(/** @type {string} */ (to))
  );
}

/** Statuses a donor may cancel from (ADR-0016 decision 15). Never `accepted`. @readonly */
export const DONOR_CANCELLABLE_STATUSES = Object.freeze([
  DONATION_STATUS.LISTED,
  DONATION_STATUS.REVIEW_REQUIRED,
  DONATION_STATUS.UNALLOCATED,
]);

/**
 * Statuses that expire when `safeUntil` passes (ADR-0016 decisions 11 and 16). An `accepted`
 * donation is still awaiting handoff in Phase 5; a Phase 6 handed-over state is never here.
 * @readonly
 */
export const EXPIRABLE_STATUSES = Object.freeze([
  DONATION_STATUS.LISTED,
  DONATION_STATUS.REVIEW_REQUIRED,
  DONATION_STATUS.UNALLOCATED,
  DONATION_STATUS.ACCEPTED,
]);

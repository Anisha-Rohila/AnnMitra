import { DONATION_STATUS } from './constants.js';

/*
 * Donation state machine for Phase 4 (PHASE-4 §5, ADR-0015 D7). Cancelled and expired are
 * final. Phase 5 adds its own statuses through a new decision.
 */

/** @readonly */
export const DONATION_TRANSITIONS = Object.freeze({
  [DONATION_STATUS.LISTED]: Object.freeze([DONATION_STATUS.CANCELLED, DONATION_STATUS.EXPIRED]),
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

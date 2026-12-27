import { OFFER_STATUS } from './constants.js';

/*
 * Offer state machine (ADR-0016 §5). Only `open` has exits; every other status is final and
 * kept as history (decision 24: an accepted offer stays `accepted` after its donation expires).
 */

/** @readonly */
export const OFFER_TRANSITIONS = Object.freeze({
  [OFFER_STATUS.OPEN]: Object.freeze([
    OFFER_STATUS.ACCEPTED,
    OFFER_STATUS.DECLINED,
    OFFER_STATUS.EXPIRED,
    OFFER_STATUS.WITHDRAWN,
    OFFER_STATUS.CLOSED_SAFETY_REVIEW,
  ]),
  [OFFER_STATUS.ACCEPTED]: Object.freeze([]),
  [OFFER_STATUS.DECLINED]: Object.freeze([]),
  [OFFER_STATUS.EXPIRED]: Object.freeze([]),
  [OFFER_STATUS.WITHDRAWN]: Object.freeze([]),
  [OFFER_STATUS.CLOSED_SAFETY_REVIEW]: Object.freeze([]),
});

/**
 * @param {unknown} from
 * @param {unknown} to
 */
export function canOfferTransition(from, to) {
  return (
    typeof from === 'string' &&
    Object.hasOwn(OFFER_TRANSITIONS, from) &&
    OFFER_TRANSITIONS[from].includes(/** @type {string} */ (to))
  );
}

import mongoose from 'mongoose';
import {
  DONATION_STATUS,
  NOTIFICATION_TYPE,
  OFFER_STATUS,
  RECHECK_TRIGGER,
} from '@annmitra/shared';
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_SYSTEM_IP } from '../audit/audit.constants.js';
import { Donation } from '../donations/donation.model.js';
import { toObjectId } from '../foodSafety/validation.js';
import { notify, op, recheckDonation } from './offer.domain.js';
import { Offer } from './offer.model.js';
import { holdForReview } from './safetyHold.js';

/**
 * What one timeout call did: a genuine lapse, a safety hold instead of a lapse, or nothing.
 * @readonly
 */
export const TIMEOUT_OUTCOME = Object.freeze({
  EXPIRED: 'expired',
  REVIEW_REQUIRED: 'review_required',
});

/*
 * Offer timeout (ADR-0016 §5.7, owner decision L4 of 2026-12-27). For an open offer past
 * `expiresAt`, in **one transaction**:
 *
 * 1. While the donation is still `listed` with `safeUntil > at`, re-check it against the active
 *    rules, read inside this transaction attempt (never reused across retries).
 * 2. Re-check fails: the §6.2 hold instead of a lapse — donation `listed → review_required`,
 *    this offer `open → closed_safety_review`, one `donation.recheck_failed` (system, no actor,
 *    `trigger: 'offer_timeout'`). No `offer.expired`: the NGO is not counted as lapsed and stays
 *    eligible after a relist (decision 20).
 * 3. Re-check passes, or `safeUntil` has passed (expiry takes precedence; the re-check does not
 *    run): the genuine timeout, `open → expired` with `offer.expired` (system), unchanged.
 *
 * Every write is conditional (`status: 'open'`, donation `listed`), so a racing accept, cancel,
 * expiry or second timeout changes state exactly once, and a closed offer or a moved donation is
 * never processed again. Callable only: nothing schedules it (§12 item 8).
 */
export function createOfferTimeout({ audit, activeRules, useByCutoff, now = () => new Date() }) {
  if (typeof audit !== 'function') throw new TypeError('An audit writer is required');
  if (typeof activeRules !== 'function') throw new TypeError('activeRules is required');
  if (typeof useByCutoff !== 'string') throw new TypeError('useByCutoff is required');

  async function genuineTimeout(offer, at, session) {
    const expired = await Offer.findOneAndUpdate(
      { _id: offer._id, status: OFFER_STATUS.OPEN, expiresAt: op({ $lte: at }) },
      { $set: { status: OFFER_STATUS.EXPIRED, closedAt: at } },
      { returnDocument: 'after', session, runValidators: true },
    );
    if (!expired) return null;
    await audit(
      {
        action: AUDIT_ACTIONS.OFFER_EXPIRED,
        entity: AUDIT_ENTITIES.OFFER,
        entityId: expired._id,
        ip: AUDIT_SYSTEM_IP,
        before: { status: OFFER_STATUS.OPEN },
        after: {
          status: OFFER_STATUS.EXPIRED,
          donationId: String(expired.donation),
          allocationRound: expired.allocationRound,
          attempt: expired.attempt,
        },
      },
      { session },
    );
    await notify(
      [
        {
          user: expired.recipientUser,
          type: NOTIFICATION_TYPE.OFFER_CLOSED,
          ref: String(expired._id),
          donation: expired.donation,
          offer: expired._id,
        },
      ],
      session,
    );
    return TIMEOUT_OUTCOME.EXPIRED;
  }

  /**
   * @returns {Promise<'expired' | 'review_required' | null>} what this call did; null if the
   *   offer was not open and due (already closed, not yet due, or unknown)
   */
  async function expireOffer(id, at = now()) {
    const offerId = toObjectId(id);
    if (!offerId) return null;
    const session = await mongoose.startSession();
    try {
      let outcome = null;
      await session.withTransaction(async () => {
        outcome = null;
        const offer = await Offer.findOne({
          _id: offerId,
          status: OFFER_STATUS.OPEN,
          expiresAt: op({ $lte: at }),
        }).session(session);
        if (!offer) return;
        const donation = await Donation.findOne({
          _id: offer.donation,
          status: DONATION_STATUS.LISTED,
          safeUntil: op({ $gt: at }),
        }).session(session);
        if (donation) {
          const recheck = recheckDonation(donation, await activeRules(), at, useByCutoff);
          if (!recheck.ok) {
            const held = await holdForReview({
              donationId: donation._id,
              at,
              recheck,
              trigger: RECHECK_TRIGGER.OFFER_TIMEOUT,
              audit,
              session,
            });
            // Not held means the donation moved in this snapshot; a write conflict will retry.
            if (held) outcome = TIMEOUT_OUTCOME.REVIEW_REQUIRED;
            return;
          }
        }
        outcome = await genuineTimeout(offer, at, session);
      });
      return outcome;
    } finally {
      await session.endSession();
    }
  }

  async function findDueOffers(limit, at = now()) {
    return Offer.find({ status: OFFER_STATUS.OPEN, expiresAt: op({ $lte: at }) }, { _id: 1 })
      .sort({ expiresAt: 1 })
      .limit(limit)
      .lean();
  }

  return { expireOffer, findDueOffers };
}

/**
 * One manual pass: time out due offers, then run one allocation step per due donation
 * (ADR-0016 §5.2, §5.7). **Not scheduled**: no timer, cron or worker calls it; it is for tests
 * and the manual development script until the owner authorises scheduling (§12 item 8).
 */
export function createAllocationPass({ allocator, offerTimeout, logger, batchLimit = 100 }) {
  return async function runOnce() {
    const summary = { offersExpired: 0, offered: 0, unallocated: 0, reviewRequired: 0, failed: 0 };
    for (const { _id } of await offerTimeout.findDueOffers(batchLimit)) {
      try {
        const outcome = await offerTimeout.expireOffer(_id);
        if (outcome === TIMEOUT_OUTCOME.EXPIRED) summary.offersExpired += 1;
        if (outcome === TIMEOUT_OUTCOME.REVIEW_REQUIRED) summary.reviewRequired += 1;
      } catch (error) {
        summary.failed += 1;
        logger?.error(
          { event: 'offer_timeout_failed', err: { name: error?.name } },
          'Offer timeout failed',
        );
      }
    }
    for (const { _id } of await allocator.findDueForAllocation(batchLimit)) {
      try {
        const { outcome } = await allocator.allocateOne(_id);
        if (outcome === 'offered') summary.offered += 1;
        if (outcome === 'unallocated') summary.unallocated += 1;
        if (outcome === 'review_required') summary.reviewRequired += 1;
      } catch (error) {
        summary.failed += 1;
        logger?.error(
          { event: 'allocation_failed', err: { name: error?.name } },
          'Allocation failed',
        );
      }
    }
    return summary;
  };
}

import mongoose from 'mongoose';
import {
  DONATION_STATUS,
  NOTIFICATION_TYPE,
  OFFER_CLOSED_REASON,
  OFFER_STATUS,
} from '@annmitra/shared';
import { closeOpenOffer, notify } from '../offers/offer.domain.js';
import { Donation } from './donation.model.js';
import { DONATION_AUDIT } from './donation.service.js';
import { expiryFilter } from './donation.domain.js';
import { toObjectId } from '../foodSafety/validation.js';
import { AUDIT_ACTIONS, AUDIT_SYSTEM_IP } from '../audit/audit.constants.js';

/*
 * The write side of automatic expiry (ADR-0015 D7; Phase 5 statuses from ADR-0016 §7), for
 * `expiryRunner`. **Not wired, not scheduled:** no sweeper calls it (PHASE-4-PLAN §47.3). Its audit entry has no
 * HTTP request, so it is `donation.expired` with `ip: 'system'` and no actor, which the audit
 * service allows under ADR-0015 D17. If the audit write fails, the transaction aborts and the
 * donation stays `listed`: expiry never happens without its audit entry.
 *
 * Guarantees:
 * - Conditional: only an expirable status with `safeUntil ≤ at` changes, so a cancel or a second runner that
 *   got there first makes this a no-op (`false`, counted as skipped), never a second write.
 * - Atomic: the status change and its audit entry commit together or not at all.
 * - Retry-safe: a failed call leaves the donation unchanged; the next run finds it again.
 */

/**
 * @param {{ audit: (entry: object, options: { session: unknown }) => Promise<unknown> }} deps
 * @returns {(id: unknown, at: Date) => Promise<boolean>} true if this call expired it
 */
export function createExpireOne({ audit }) {
  if (typeof audit !== 'function') throw new TypeError('An audit writer is required');

  return async function expireOne(id, at) {
    if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
      throw new TypeError('expireOne needs a valid Date');
    }
    const donationId = toObjectId(id);
    if (!donationId) return false;
    const { status, safeUntil } = expiryFilter(at);
    const session = await mongoose.startSession();
    try {
      let expired = false;
      await session.withTransaction(async () => {
        expired = false;
        // Phase 5 (ADR-0016 §7): any expirable status; the status before is read inside the
        // transaction so the audit entry records it. An accepted offer is left `accepted` as
        // history (decision 24); only an open offer is closed (`withdrawn`).
        const before = await Donation.findOne(
          {
            _id: donationId,
            status: mongoose.trusted(status),
            safeUntil: mongoose.trusted(safeUntil),
          },
          { status: 1 },
        ).session(session);
        if (!before) return;
        const updated = await Donation.findOneAndUpdate(
          { _id: donationId, status: before.status, safeUntil: mongoose.trusted(safeUntil) },
          { $set: { status: DONATION_STATUS.EXPIRED, expiredAt: at } },
          { returnDocument: 'after', session, runValidators: true },
        );
        if (!updated) return;
        const closed = await closeOpenOffer(
          donationId,
          {
            status: OFFER_STATUS.WITHDRAWN,
            closedReason: OFFER_CLOSED_REASON.DONATION_EXPIRED,
            closedAt: at,
          },
          session,
        );
        if (closed) {
          await notify(
            [
              {
                user: closed.recipientUser,
                type: NOTIFICATION_TYPE.OFFER_CLOSED,
                ref: String(closed._id),
                donation: donationId,
                offer: closed._id,
              },
            ],
            session,
          );
        }
        await audit(
          {
            action: AUDIT_ACTIONS.DONATION_EXPIRED,
            entity: DONATION_AUDIT.ENTITY,
            entityId: updated._id,
            ip: AUDIT_SYSTEM_IP,
            before: { status: before.status },
            after: {
              status: DONATION_STATUS.EXPIRED,
              ...(closed && { closedOfferId: String(closed._id) }),
            },
          },
          { session },
        );
        expired = true;
      });
      return expired;
    } finally {
      await session.endSession();
    }
  };
}

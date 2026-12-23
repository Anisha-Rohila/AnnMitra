import mongoose from 'mongoose';
import { DONATION_STATUS } from '@annmitra/shared';
import { Donation } from './donation.model.js';
import { DONATION_AUDIT } from './donation.service.js';
import { expiryFilter } from './donation.domain.js';
import { toObjectId } from '../foodSafety/validation.js';

/*
 * The write side of automatic expiry (`listed → expired`, ADR-0015 D7), for `expiryRunner`.
 * **Prepared, not wired, not scheduled:** its audit entry has no HTTP request, which needs D17
 * (proposed, not approved). With the approved Phase 1 `recordAudit` every call is refused (the
 * `donation.expired` action is unknown and `ip: 'system'` is reserved for `admin.seeded`), the
 * transaction aborts and the donation stays `listed`: expiry never happens without its audit
 * entry. Tests prove that against the real audit service.
 *
 * Guarantees, once D17 is approved:
 * - Conditional: only `listed` with `safeUntil ≤ at` changes, so a cancel or a second runner that
 *   got there first makes this a no-op (`false`, counted as skipped), never a second write.
 * - Atomic: the status change and its audit entry commit together or not at all.
 * - Retry-safe: a failed call leaves the donation `listed`; the next run finds it again.
 */

/** The audit action D17 would allow; it is not in `audit.constants.js` (not approved). */
export const DONATION_EXPIRED_ACTION = 'donation.expired';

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
        const updated = await Donation.findOneAndUpdate(
          {
            _id: donationId,
            status,
            safeUntil: mongoose.trusted(safeUntil),
          },
          { $set: { status: DONATION_STATUS.EXPIRED, expiredAt: at } },
          { returnDocument: 'after', session, runValidators: true },
        );
        if (!updated) return;
        await audit(
          {
            action: DONATION_EXPIRED_ACTION,
            entity: DONATION_AUDIT.ENTITY,
            entityId: updated._id,
            ip: 'system',
            before: { status: DONATION_STATUS.LISTED },
            after: { status: DONATION_STATUS.EXPIRED },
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

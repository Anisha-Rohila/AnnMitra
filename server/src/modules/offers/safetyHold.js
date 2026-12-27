import { DONATION_STATUS, NOTIFICATION_TYPE, OFFER_STATUS } from '@annmitra/shared';
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_SYSTEM_IP } from '../audit/audit.constants.js';
import { Donation } from '../donations/donation.model.js';
import { adminIds, closeOpenOffer, donationRef, notify, op } from './offer.domain.js';

/**
 * A failed safety re-check (ADR-0016 §6.2, decisions 9–11 and 17), inside the caller's
 * transaction: donation `listed → review_required` (only while `safeUntil > at`, so expiry takes
 * precedence), the open offer `open → closed_safety_review`, one `donation.recheck_failed` entry
 * and the notifications. A donation already under review matches nothing: no second entry.
 *
 * Attribution (decisions 17 and 25), same action in all three contexts: from the allocator
 * (`trigger: 'allocation'`) and the offer timeout (`trigger: 'offer_timeout'`) there is no
 * request, so `ip: 'system'` and no actor; from an accept request (`trigger: 'offer_accept'`),
 * the accepting user and the request IP.
 *
 * @param {{ donationId: unknown, at: Date, recheck: { failedCodes: string[], ruleVersions: object[] },
 *   trigger: string, actor?: unknown, ip?: string, audit: Function, session: unknown }} args
 * @returns {Promise<boolean>} true if this call moved the donation to review
 */
export async function holdForReview({
  donationId,
  at,
  recheck,
  trigger,
  actor,
  ip,
  audit,
  session,
}) {
  const held = await Donation.findOneAndUpdate(
    { _id: donationId, status: DONATION_STATUS.LISTED, safeUntil: op({ $gt: at }) },
    { $set: { status: DONATION_STATUS.REVIEW_REQUIRED, reviewRequiredAt: at } },
    { returnDocument: 'after', session, runValidators: true },
  );
  if (!held) return false;
  const closed = await closeOpenOffer(
    held._id,
    { status: OFFER_STATUS.CLOSED_SAFETY_REVIEW, closedAt: at },
    session,
  );
  const fromRequest = actor !== undefined && actor !== null;
  await audit(
    {
      ...(fromRequest && { actor }),
      action: AUDIT_ACTIONS.DONATION_RECHECK_FAILED,
      entity: AUDIT_ENTITIES.DONATION,
      entityId: held._id,
      ip: fromRequest ? ip : AUDIT_SYSTEM_IP,
      before: { status: DONATION_STATUS.LISTED },
      after: {
        status: DONATION_STATUS.REVIEW_REQUIRED,
        trigger,
        failedCodes: recheck.failedCodes,
        ruleVersions: recheck.ruleVersions,
        allocationRound: held.allocationRound,
        ...(closed && { closedOfferId: String(closed._id) }),
      },
    },
    { session },
  );
  const ref = donationRef(held);
  const type = NOTIFICATION_TYPE.DONATION_REVIEW_REQUIRED;
  await notify(
    [
      { user: held.donor, type, ref, donation: held._id },
      ...(await adminIds(session)).map((user) => ({ user, type, ref, donation: held._id })),
      ...(closed
        ? [
            {
              user: closed.recipientUser,
              type: NOTIFICATION_TYPE.OFFER_CLOSED,
              ref: String(closed._id),
              donation: held._id,
              offer: closed._id,
            },
          ]
        : []),
    ],
    session,
  );
  return true;
}

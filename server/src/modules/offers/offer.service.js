import mongoose from 'mongoose';
import {
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  DECLINE_REASON,
  VALIDATION_CODES,
  DONATION_API_ERROR_CODES,
  DONATION_STATUS,
  NOTIFICATION_TYPE,
  OFFER_API_ERROR_CODES,
  OFFER_STATUS,
  RECHECK_TRIGGER,
  VERIFICATION_STATUS,
  declineOfferSchema,
  relistDonationSchema,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { Donation } from '../donations/donation.model.js';
import { donationToJSON } from '../donations/donation.domain.js';
import { parseOrThrow, toObjectId } from '../foodSafety/validation.js';
import { Organization } from '../organizations/organization.model.js';
import { Notification } from './notification.model.js';
import {
  donationRef,
  notify,
  offerToAdminJSON,
  offerToNgoJSON,
  op,
  recheckDonation,
} from './offer.domain.js';
import { Offer } from './offer.model.js';
import { holdForReview } from './safetyHold.js';

const notFound = () => new AppError(404, API_ERROR_CODES.NOT_FOUND);
const offerConflict = () => new AppError(409, OFFER_API_ERROR_CODES.OFFER_STATE_CONFLICT);
const donationConflict = () => new AppError(409, DONATION_API_ERROR_CODES.DONATION_STATE_CONFLICT);
const recheckFailed = () => new AppError(422, OFFER_API_ERROR_CODES.SAFETY_RECHECK_FAILED);

const INBOX_LIMIT = 50;
const ADMIN_LIST_LIMIT = 100;
/** Statuses the admin allocation list shows (view only for `unallocated`, decision 23). */
export const ADMIN_ALLOCATION_STATUSES = Object.freeze([
  DONATION_STATUS.LISTED,
  DONATION_STATUS.REVIEW_REQUIRED,
  DONATION_STATUS.UNALLOCATED,
  DONATION_STATUS.ACCEPTED,
]);

/**
 * NGO offer actions, admin allocation views and relisting, and the notification inbox
 * (ADR-0016 §5.3, §5.4, §8, §10). Every state change is a conditional update in one
 * transaction with its audit entry; user actions keep the real actor and request IP.
 *
 * @param {{ audit: Function, activeRules: () => Promise<object[]>, useByCutoff: string,
 *   now?: () => Date }} deps
 */
export function createOfferService({ audit, activeRules, useByCutoff, now = () => new Date() }) {
  if (typeof audit !== 'function' || typeof activeRules !== 'function') {
    throw new TypeError('audit and activeRules are required');
  }
  if (typeof useByCutoff !== 'string') throw new TypeError('useByCutoff is required');

  async function inTransaction(fn) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  /** The caller's own offer, or 404: foreign and unknown ids look the same. */
  async function ownOffer(id, auth) {
    const offerId = toObjectId(id);
    if (!offerId) throw notFound();
    const offer = await Offer.findById(offerId);
    if (!offer || String(offer.recipientUser) !== String(auth.userId)) throw notFound();
    return offer;
  }

  /** The offered organisation must still be the caller's and verified. */
  async function assertVerifiedOwner(offer, auth) {
    const org = await Organization.exists({
      _id: offer.organization,
      owner: auth.userId,
      'verification.status': VERIFICATION_STATUS.VERIFIED,
    });
    if (!org) throw new AppError(403, DONATION_API_ERROR_CODES.ORGANIZATION_NOT_VERIFIED);
  }

  async function listMine({ auth }) {
    const offers = await Offer.find({ recipientUser: auth.userId })
      .sort({ createdAt: -1 })
      .limit(INBOX_LIMIT)
      .lean();
    const donations = await Donation.find({
      _id: op({ $in: offers.map((o) => o.donation) }),
    }).lean();
    const byId = new Map(donations.map((d) => [String(d._id), d]));
    return offers.map((o) => offerToNgoJSON(o, byId.get(String(o.donation))));
  }

  async function getMine({ id, auth }) {
    const offer = await ownOffer(id, auth);
    const donation = await Donation.findById(offer.donation).lean();
    return offerToNgoJSON(offer, donation);
  }

  /**
   * Accept (ADR-0016 §5.3). One transaction: the offer must be open and unexpired and the
   * donation listed with `safeUntil > now` (else 409); then a fresh re-check. On pass both move to
   * `accepted` with `offer.accepted`. On failure the §6.2 hold runs **in this request** (decision
   * 17: attributed to the accepting user and request IP), commits, and the response is 422.
   */
  async function accept({ id, auth, ip }) {
    const existing = await ownOffer(id, auth);
    if (existing.status === OFFER_STATUS.ACCEPTED) {
      const donation = await Donation.findById(existing.donation).lean();
      return offerToNgoJSON(existing, donation);
    }
    await assertVerifiedOwner(existing, auth);
    const outcome = await inTransaction(async (session) => {
      const at = now();
      const offer = await Offer.findOne({
        _id: existing._id,
        status: OFFER_STATUS.OPEN,
        expiresAt: op({ $gt: at }),
      }).session(session);
      if (!offer) throw offerConflict();
      const donation = await Donation.findOne({
        _id: offer.donation,
        status: DONATION_STATUS.LISTED,
        safeUntil: op({ $gt: at }),
      }).session(session);
      if (!donation) throw donationConflict();

      // Read the active rules on every transaction attempt, never before it: a retry after a
      // concurrent rule withdrawal must see the withdrawal (fail closed).
      const recheck = recheckDonation(donation, await activeRules(), at, useByCutoff);
      if (!recheck.ok) {
        const held = await holdForReview({
          donationId: donation._id,
          at,
          recheck,
          trigger: RECHECK_TRIGGER.OFFER_ACCEPT,
          actor: auth.userId,
          ip,
          audit,
          session,
        });
        if (!held) throw donationConflict();
        return { failed: true };
      }

      const accepted = await Offer.findOneAndUpdate(
        { _id: offer._id, status: OFFER_STATUS.OPEN, expiresAt: op({ $gt: at }) },
        { $set: { status: OFFER_STATUS.ACCEPTED, respondedAt: at } },
        { returnDocument: 'after', session, runValidators: true },
      );
      if (!accepted) throw offerConflict();
      const updated = await Donation.findOneAndUpdate(
        { _id: donation._id, status: DONATION_STATUS.LISTED, safeUntil: op({ $gt: at }) },
        {
          $set: {
            status: DONATION_STATUS.ACCEPTED,
            acceptedAt: at,
            acceptedOrganization: offer.organization,
          },
        },
        { returnDocument: 'after', session, runValidators: true },
      );
      if (!updated) throw donationConflict();
      await audit(
        {
          actor: auth.userId,
          action: AUDIT_ACTIONS.OFFER_ACCEPTED,
          entity: AUDIT_ENTITIES.OFFER,
          entityId: accepted._id,
          ip,
          before: { status: OFFER_STATUS.OPEN },
          after: {
            status: OFFER_STATUS.ACCEPTED,
            donationId: String(updated._id),
            donationStatus: DONATION_STATUS.ACCEPTED,
            allocationRound: accepted.allocationRound,
            ruleVersions: recheck.ruleVersions,
          },
        },
        { session },
      );
      await notify(
        [
          {
            user: updated.donor,
            type: NOTIFICATION_TYPE.DONATION_ACCEPTED,
            ref: donationRef(updated),
            donation: updated._id,
            offer: accepted._id,
          },
        ],
        session,
      );
      return { offer: accepted, donation: updated };
    });
    if (outcome.failed) throw recheckFailed();
    return offerToNgoJSON(outcome.offer, outcome.donation);
  }

  /**
   * Decline (ADR-0016 §5.4, decision 21). The reason is audited; the note is stored on the offer
   * for admins and never written to the audit log. No reason changes routing or starts a safety
   * transition: the next step is an ordinary allocation step.
   */
  async function decline({ id, auth, ip, body }) {
    const input = parseOrThrow(declineOfferSchema, body ?? {});
    const existing = await ownOffer(id, auth);
    if (existing.status === OFFER_STATUS.DECLINED) {
      return offerToNgoJSON(existing, await Donation.findById(existing.donation).lean());
    }
    const updated = await inTransaction(async (session) => {
      const at = now();
      const offer = await Offer.findOneAndUpdate(
        { _id: existing._id, status: OFFER_STATUS.OPEN, expiresAt: op({ $gt: at }) },
        {
          $set: {
            status: OFFER_STATUS.DECLINED,
            respondedAt: at,
            declineReason: input.reason,
            ...(input.note && { declineNote: input.note }),
          },
        },
        { returnDocument: 'after', session, runValidators: true },
      );
      if (!offer) throw offerConflict();
      await audit(
        {
          actor: auth.userId,
          action: AUDIT_ACTIONS.OFFER_DECLINED,
          entity: AUDIT_ENTITIES.OFFER,
          entityId: offer._id,
          ip,
          before: { status: OFFER_STATUS.OPEN },
          after: {
            status: OFFER_STATUS.DECLINED,
            reason: input.reason,
            donationId: String(offer.donation),
            allocationRound: offer.allocationRound,
          },
        },
        { session },
      );
      return offer;
    });
    return offerToNgoJSON(updated, await Donation.findById(updated.donation).lean());
  }

  /**
   * Admin relist from review (ADR-0016 §8, decisions 12–13, 19–20). Explicit admin action
   * only; fresh passing re-check; `safeUntil` still in the future; `allocationRound + 1`.
   * Earlier offers stay; `declined`/`expired` organisations stay excluded (the allocator).
   */
  async function relist({ id, auth, ip, body }) {
    const input = parseOrThrow(relistDonationSchema, body ?? {});
    const donationId = toObjectId(id);
    if (!donationId || !(await Donation.exists({ _id: donationId }))) throw notFound();
    return inTransaction(async (session) => {
      const at = now();
      const donation = await Donation.findOne({
        _id: donationId,
        status: DONATION_STATUS.REVIEW_REQUIRED,
        safeUntil: op({ $gt: at }),
      }).session(session);
      if (!donation) throw donationConflict();
      // Read the active rules on every transaction attempt, never before it: a retry after a
      // concurrent rule withdrawal must see the withdrawal (fail closed).
      const recheck = recheckDonation(donation, await activeRules(), at, useByCutoff);
      if (!recheck.ok) throw recheckFailed();
      const previousRound = donation.allocationRound;
      const updated = await Donation.findOneAndUpdate(
        {
          _id: donationId,
          status: DONATION_STATUS.REVIEW_REQUIRED,
          allocationRound: previousRound,
          safeUntil: op({ $gt: at }),
        },
        { $set: { status: DONATION_STATUS.LISTED }, $inc: { allocationRound: 1 } },
        { returnDocument: 'after', session, runValidators: true },
      );
      if (!updated) throw donationConflict();
      await audit(
        {
          actor: auth.userId,
          action: AUDIT_ACTIONS.DONATION_RELISTED,
          entity: AUDIT_ENTITIES.DONATION,
          entityId: updated._id,
          ip,
          before: { status: DONATION_STATUS.REVIEW_REQUIRED, allocationRound: previousRound },
          after: {
            status: DONATION_STATUS.LISTED,
            allocationRound: updated.allocationRound,
            ruleVersions: recheck.ruleVersions,
            recheckedAt: at.toISOString(),
            ...(input.note && { note: input.note }),
          },
        },
        { session },
      );
      await notify(
        [
          {
            user: updated.donor,
            type: NOTIFICATION_TYPE.DONATION_RELISTED,
            ref: donationRef(updated),
            donation: updated._id,
          },
        ],
        session,
      );
      return donationToJSON(updated);
    });
  }

  /** Admin list by status. View only: no action on `unallocated` (decision 23). */
  async function adminList({ status }) {
    if (!ADMIN_ALLOCATION_STATUSES.includes(status)) {
      throw new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
        details: [{ path: 'status', code: VALIDATION_CODES.INVALID_TYPE }],
      });
    }
    const donations = await Donation.find({ status })
      .sort({ safeUntil: 1 })
      .limit(ADMIN_LIST_LIMIT)
      .lean();
    return donations.map(donationToJSON);
  }

  /** Admin: a donation and all its offers with scores and factors (admins only, P9). */
  async function adminDetail({ id }) {
    const donationId = toObjectId(id);
    if (!donationId) throw notFound();
    const donation = await Donation.findById(donationId).lean();
    if (!donation) throw notFound();
    const offers = await Offer.find({ donation: donationId }).sort({ createdAt: 1 }).lean();
    return { donation: donationToJSON(donation), offers: offers.map(offerToAdminJSON) };
  }

  /** Admin-only list of `quality_concern` declines (decision 21): visibility, not a gate. */
  async function qualityConcerns() {
    const offers = await Offer.find({ declineReason: DECLINE_REASON.QUALITY_CONCERN })
      .sort({ respondedAt: -1 })
      .limit(ADMIN_LIST_LIMIT)
      .lean();
    return offers.map(offerToAdminJSON);
  }

  /** The caller's notifications, newest first. Ids only (decision 8). */
  async function notifications({ auth }) {
    const rows = await Notification.find({ user: auth.userId })
      .sort({ createdAt: -1 })
      .limit(INBOX_LIMIT)
      .lean();
    return rows.map((n) => ({
      id: String(n._id),
      type: n.type,
      donationId: String(n.donation),
      offerId: n.offer ? String(n.offer) : null,
      readAt: n.readAt ?? null,
      createdAt: n.createdAt,
    }));
  }

  async function markRead({ id, auth }) {
    const notificationId = toObjectId(id);
    if (!notificationId) throw notFound();
    const updated = await Notification.findOneAndUpdate(
      { _id: notificationId, user: auth.userId },
      { $set: { readAt: now() } },
      { returnDocument: 'after' },
    );
    if (!updated) throw notFound();
    return { id: String(updated._id), readAt: updated.readAt };
  }

  return {
    listMine,
    getMine,
    accept,
    decline,
    relist,
    adminList,
    adminDetail,
    qualityConcerns,
    notifications,
    markRead,
  };
}

import mongoose from 'mongoose';
import {
  DONATION_STATUS,
  EXCLUDING_OFFER_STATUSES,
  NOTIFICATION_TYPE,
  OFFER_STATUS,
  OFFER_TIER,
  ORGANIZATION_TYPES,
  PHASE5_SCORING,
  RECHECK_TRIGGER,
  UNALLOCATED_REASON,
  USER_STANDING,
  VERIFICATION_STATUS,
  candidateFactors,
  needFactors,
  weightedScore,
} from '@annmitra/shared';
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_SYSTEM_IP } from '../audit/audit.constants.js';
import { Donation } from '../donations/donation.model.js';
import { Organization } from '../organizations/organization.model.js';
import { toObjectId } from '../foodSafety/validation.js';
import { adminIds, donationRef, notify, op, recheckDonation } from './offer.domain.js';
import { Offer } from './offer.model.js';
import { holdForReview } from './safetyHold.js';

/*
 * One allocation step for one donation (ADR-0016 §5.2). It runs **without an HTTP request**,
 * so its audit entries use `ip: 'system'` and no actor (decision 5). It is a callable
 * function only: nothing in the application schedules it (ADR-0016 §5.7, §12 item 8).
 *
 * 1. The donation must be `listed`, `safeUntil > now`, with no open offer.
 * 2. Fresh safety re-check (D13). Failure: `review_required` (§6.2).
 * 3. Candidates: verified NGOs within the radius whose owner is active, accepting the human
 *    tier, diet-compatible, feasible and with capacity left; minus organisations already
 *    offered in this round and, in every round, those whose offer ended `declined` or
 *    `expired` (decisions 19–20). Scored with R = 0.5 and N = 0.5 without history (decision 18).
 * 4. Attempts in this round < `offers.maxAttemptsPerTier` and a candidate: open an offer.
 * 5. Otherwise `unallocated`: `attempts_exhausted` when the round used every attempt, else
 *    `no_eligible_ngo` (decision 14). No retry and no next tier (decision 2).
 */

const DUPLICATE_KEY = 11000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Start of the current UTC day: "capacity today". */
const startOfUtcDay = (at) =>
  new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

/**
 * @param {{ audit: Function, activeRules: () => Promise<object[]>, getSetting: (key: string) => Promise<unknown>,
 *   useByCutoff: string, now?: () => Date }} deps
 */
export function createAllocator({
  audit,
  activeRules,
  getSetting,
  useByCutoff,
  now = () => new Date(),
}) {
  if (typeof audit !== 'function' || typeof activeRules !== 'function') {
    throw new TypeError('audit and activeRules are required');
  }
  if (typeof getSetting !== 'function') throw new TypeError('getSetting is required');
  if (typeof useByCutoff !== 'string') throw new TypeError('useByCutoff is required');

  async function settings() {
    const [weights, radiusKm, timeoutMinutes, maxAttempts, avgSpeedKmh, handlingBufferMinutes] =
      await Promise.all([
        getSetting('allocation.weights'),
        getSetting('allocation.initialRadiusKm'),
        getSetting('offers.timeoutMinutes'),
        getSetting('offers.maxAttemptsPerTier'),
        getSetting('feasibility.avgSpeedKmh'),
        getSetting('feasibility.handlingBufferMinutes'),
      ]);
    return { weights, radiusKm, timeoutMinutes, maxAttempts, avgSpeedKmh, handlingBufferMinutes };
  }

  /** Servings accepted per organisation since `since` (accepted donations, Phase 5). */
  async function acceptedServings(orgIds, since) {
    if (orgIds.length === 0) return new Map();
    const rows = await Donation.aggregate([
      { $match: { acceptedOrganization: op({ $in: orgIds }), acceptedAt: op({ $gte: since }) } },
      {
        $group: { _id: '$acceptedOrganization', servings: { $sum: { $ifNull: ['$servings', 0] } } },
      },
    ]);
    return new Map(rows.map((r) => [String(r._id), r.servings]));
  }

  /**
   * Ranked candidates (ARCHITECTURE §4.2 hard filters and score). Exported for tests and the
   * admin view; never shown to NGOs (decision 18, P9).
   */
  async function rankCandidates(donation, offers, config, at) {
    const round = donation.allocationRound ?? 1;
    const excluded = new Set(
      offers
        .filter((o) => o.allocationRound === round || EXCLUDING_OFFER_STATUSES.includes(o.status))
        .map((o) => String(o.organization)),
    );
    const near = await Organization.aggregate([
      {
        $geoNear: {
          near: donation.location,
          distanceField: 'distanceMeters',
          maxDistance: config.radiusKm * 1000,
          spherical: true,
          query: {
            type: ORGANIZATION_TYPES.NGO,
            'verification.status': VERIFICATION_STATUS.VERIFIED,
            acceptsTiers: OFFER_TIER,
          },
        },
      },
      { $lookup: { from: 'users', localField: 'owner', foreignField: '_id', as: 'ownerUser' } },
      { $unwind: '$ownerUser' },
      { $match: { 'ownerUser.standing': USER_STANDING.ACTIVE } },
      {
        $project: {
          owner: 1,
          distanceMeters: 1,
          dailyCapacityServings: 1,
          beneficiaryCount: 1,
          dietaryAccepts: 1,
        },
      },
    ]);
    const diets = new Set((donation.items ?? []).map((item) => item.diet));
    const eligible = near.filter(
      (org) =>
        !excluded.has(String(org._id)) &&
        (!org.dietaryAccepts?.length || [...diets].every((d) => org.dietaryAccepts.includes(d))),
    );
    const ids = eligible.map((org) => org._id);
    const [today, week] = await Promise.all([
      acceptedServings(ids, startOfUtcDay(at)),
      acceptedServings(ids, new Date(at.getTime() - PHASE5_SCORING.needWindowDays * DAY_MS)),
    ]);
    const servings = donation.servings ?? 1;
    const safeMinutes = (donation.safeUntil.getTime() - at.getTime()) / 60_000;
    const scored = [];
    for (const org of eligible) {
      const key = String(org._id);
      const remainingCapacity = org.dailyCapacityServings
        ? org.dailyCapacityServings - (today.get(key) ?? 0)
        : null;
      const factors = candidateFactors(
        { distanceKm: org.distanceMeters / 1000, remainingCapacity },
        { servings, safeMinutes, ...config },
      );
      if (!factors) continue;
      const received = week.get(key) ?? 0;
      scored.push({
        org,
        distanceKm: org.distanceMeters / 1000,
        factors,
        needRatio: received > 0 && org.beneficiaryCount ? org.beneficiaryCount / received : null,
      });
    }
    const needs = needFactors(scored);
    return scored
      .map((c, i) => {
        const factors = { ...c.factors, N: needs[i] };
        return { ...c, factors, score: weightedScore(factors, config.weights) };
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.distanceKm - b.distanceKm ||
          String(a.org._id).localeCompare(String(b.org._id)),
      );
  }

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

  async function markUnallocated(donation, reason, attempts, at) {
    return inTransaction(async (session) => {
      if (
        await Offer.exists({ donation: donation._id, status: OFFER_STATUS.OPEN }).session(session)
      ) {
        return false;
      }
      const updated = await Donation.findOneAndUpdate(
        {
          _id: donation._id,
          status: DONATION_STATUS.LISTED,
          allocationRound: donation.allocationRound,
          safeUntil: op({ $gt: at }),
        },
        { $set: { status: DONATION_STATUS.UNALLOCATED, unallocatedAt: at } },
        { returnDocument: 'after', session, runValidators: true },
      );
      if (!updated) return false;
      await audit(
        {
          action: AUDIT_ACTIONS.DONATION_UNALLOCATED,
          entity: AUDIT_ENTITIES.DONATION,
          entityId: updated._id,
          ip: AUDIT_SYSTEM_IP,
          before: { status: DONATION_STATUS.LISTED },
          after: {
            status: DONATION_STATUS.UNALLOCATED,
            reason,
            allocationRound: updated.allocationRound,
            attempts,
          },
        },
        { session },
      );
      const type = NOTIFICATION_TYPE.DONATION_UNALLOCATED;
      const ref = donationRef(updated);
      await notify(
        [
          { user: updated.donor, type, ref, donation: updated._id },
          ...(await adminIds(session)).map((user) => ({ user, type, ref, donation: updated._id })),
        ],
        session,
      );
      return true;
    });
  }

  async function openOffer(donation, candidate, attempt, config, at) {
    try {
      return await inTransaction(async (session) => {
        // Touch the donation under its expected state: a concurrent cancel, expiry, accept or
        // second allocator then conflicts with this transaction, and the loser retries or stops.
        const touched = await Donation.updateOne(
          {
            _id: donation._id,
            status: DONATION_STATUS.LISTED,
            allocationRound: donation.allocationRound,
            safeUntil: op({ $gt: at }),
          },
          { $set: { lastAllocationAt: at } },
          { session },
        );
        if (touched.matchedCount !== 1) return null;
        const [offer] = await Offer.create(
          [
            {
              donation: donation._id,
              organization: candidate.org._id,
              recipientUser: candidate.org.owner,
              allocationRound: donation.allocationRound,
              attempt,
              score: candidate.score,
              factors: candidate.factors,
              distanceKm: candidate.distanceKm,
              expiresAt: new Date(at.getTime() + config.timeoutMinutes * 60_000),
            },
          ],
          { session },
        );
        await audit(
          {
            action: AUDIT_ACTIONS.OFFER_CREATED,
            entity: AUDIT_ENTITIES.OFFER,
            entityId: offer._id,
            ip: AUDIT_SYSTEM_IP,
            after: {
              status: OFFER_STATUS.OPEN,
              donationId: String(donation._id),
              organizationId: String(candidate.org._id),
              allocationRound: donation.allocationRound,
              attempt,
            },
          },
          { session },
        );
        await notify(
          [
            {
              user: offer.recipientUser,
              type: NOTIFICATION_TYPE.OFFER_RECEIVED,
              ref: String(offer._id),
              donation: donation._id,
              offer: offer._id,
            },
          ],
          session,
        );
        return offer;
      });
    } catch (error) {
      // Another allocator opened an offer first (the partial unique index): not an error.
      if (error?.code === DUPLICATE_KEY) return null;
      throw error;
    }
  }

  /**
   * @param {unknown} id
   * @returns {Promise<{ outcome: 'offered' | 'unallocated' | 'review_required' | 'skipped',
   *   offerId?: string, reason?: string }>}
   */
  async function allocateOne(id) {
    const donationId = toObjectId(id);
    if (!donationId) return { outcome: 'skipped' };
    const at = now();
    const donation = await Donation.findOne({
      _id: donationId,
      status: DONATION_STATUS.LISTED,
      safeUntil: op({ $gt: at }),
    }).lean();
    if (!donation) return { outcome: 'skipped' };
    if (await Offer.exists({ donation: donationId, status: OFFER_STATUS.OPEN })) {
      return { outcome: 'skipped' };
    }

    const recheck = recheckDonation(donation, await activeRules(), at, useByCutoff);
    if (!recheck.ok) {
      const held = await inTransaction((session) =>
        holdForReview({
          donationId,
          at,
          recheck,
          trigger: RECHECK_TRIGGER.ALLOCATION,
          audit,
          session,
        }),
      );
      return { outcome: held ? 'review_required' : 'skipped' };
    }

    const config = await settings();
    const offers = await Offer.find({ donation: donationId }).lean();
    const attempts = offers.filter((o) => o.allocationRound === donation.allocationRound).length;
    if (attempts >= config.maxAttempts) {
      const done = await markUnallocated(
        donation,
        UNALLOCATED_REASON.ATTEMPTS_EXHAUSTED,
        attempts,
        at,
      );
      return done
        ? { outcome: 'unallocated', reason: UNALLOCATED_REASON.ATTEMPTS_EXHAUSTED }
        : { outcome: 'skipped' };
    }
    const [best] = await rankCandidates(donation, offers, config, at);
    if (!best) {
      const done = await markUnallocated(
        donation,
        UNALLOCATED_REASON.NO_ELIGIBLE_NGO,
        attempts,
        at,
      );
      return done
        ? { outcome: 'unallocated', reason: UNALLOCATED_REASON.NO_ELIGIBLE_NGO }
        : { outcome: 'skipped' };
    }
    const offer = await openOffer(donation, best, attempts + 1, config, at);
    return offer ? { outcome: 'offered', offerId: String(offer._id) } : { outcome: 'skipped' };
  }

  /** Listed donations with no open offer, least remaining safe time first (ARCHITECTURE §4.1). */
  async function findDueForAllocation(limit) {
    const at = now();
    const busy = await Offer.distinct('donation', { status: OFFER_STATUS.OPEN });
    return Donation.find(
      { status: DONATION_STATUS.LISTED, safeUntil: op({ $gt: at }), _id: op({ $nin: busy }) },
      { _id: 1 },
    )
      .sort({ safeUntil: 1 })
      .limit(limit)
      .lean();
  }

  return { allocateOne, findDueForAllocation, rankCandidates, settings };
}

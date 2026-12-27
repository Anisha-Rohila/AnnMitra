import mongoose from 'mongoose';
import { OFFER_STATUS, ROLES, checkDonationSafety } from '@annmitra/shared';
import { User } from '../users/user.model.js';
import { fromPoint } from '../verification/verification.schema.js';
import { Notification } from './notification.model.js';
import { Offer } from './offer.model.js';

/*
 * Shared Phase 5 building blocks (ADR-0016). Every function that takes a `session` must be
 * called inside `session.withTransaction`, so the state change, its audit entry and its
 * notifications commit together or not at all.
 */

/** `mongoose.trusted` shorthand: the Phase 0 `sanitizeFilter` would neutralise operators. */
export const op = (value) => mongoose.trusted(value);

/**
 * Re-check a stored donation against the active rules (ADR-0015 D13, ADR-0016 §6). Fail
 * closed: no active rule, an error or any failed check is `ok: false`.
 * @returns {{ ok: boolean, failedCodes: string[], ruleVersions: Array<{ ruleId: string,
 *   version: number }> }}
 */
export function recheckDonation(donation, rules, at, useByCutoff) {
  let result;
  try {
    result = checkDonationSafety({
      items: donation.items,
      storage: donation.storage,
      preparedAt: donation.preparedAt ?? undefined,
      safeUntil: donation.safeUntil,
      pickupWindow: donation.pickupWindow,
      rules,
      now: at,
      useByCutoff,
    });
  } catch {
    return { ok: false, failedCodes: ['RECHECK_ERROR'], ruleVersions: [] };
  }
  return {
    ok: result.ok,
    failedCodes: [...new Set(result.errors.map((e) => e.code))].sort(),
    ruleVersions: result.appliedRules.map((r) => ({
      ruleId: String(r.ruleId),
      version: r.version,
    })),
  };
}

/** Notification `ref` for a donation event: one per allocation round (ADR-0016 §10). */
export const donationRef = (donation) => `${donation._id}:${donation.allocationRound ?? 1}`;

/**
 * Write notifications idempotently: an upsert on the unique `{ user, type, ref }`, so a retry
 * neither duplicates nor fails. Ids only (decision 8).
 * @param {Array<{ user: unknown, type: string, ref: string, donation: unknown, offer?: unknown }>} entries
 */
export async function notify(entries, session) {
  if (entries.length === 0) return;
  await Notification.bulkWrite(
    entries.map(({ user, type, ref, donation, offer }) => ({
      updateOne: {
        filter: { user, type, ref },
        update: { $setOnInsert: { user, type, ref, donation, ...(offer && { offer }) } },
        upsert: true,
      },
    })),
    { session },
  );
}

/** Every admin user id, for escalations (decision 2; view only, decision 23). */
export async function adminIds(session) {
  const admins = await User.find({ role: ROLES.ADMIN }, { _id: 1 }).session(session).lean();
  return admins.map((a) => a._id);
}

/**
 * Close the donation's open offer, if any. Conditional on `open`, so a lost race changes
 * nothing.
 * @returns {Promise<object | null>} the closed offer
 */
export async function closeOpenOffer(donationId, set, session) {
  return Offer.findOneAndUpdate(
    { donation: donationId, status: OFFER_STATUS.OPEN },
    { $set: set },
    { returnDocument: 'after', session, runValidators: true },
  );
}

/**
 * What an NGO sees of an offer: its own offer and the donation it needs to decide. No score,
 * factors, rank or other candidates (decision 18, P9). The exact address and coordinates are
 * shown only once this NGO has accepted (ARCHITECTURE §9: exact addresses only to matched
 * parties); before that, the city and the distance are enough to decide.
 */
export function offerToNgoJSON(offer, donation) {
  const matched = offer.status === OFFER_STATUS.ACCEPTED;
  return {
    id: String(offer._id),
    status: offer.status,
    expiresAt: offer.expiresAt,
    respondedAt: offer.respondedAt ?? null,
    closedAt: offer.closedAt ?? null,
    closedReason: offer.closedReason ?? null,
    declineReason: offer.declineReason ?? null,
    distanceKm: Math.round(offer.distanceKm * 10) / 10,
    createdAt: offer.createdAt,
    donation: donation
      ? {
          id: String(donation._id),
          status: donation.status,
          items: (donation.items ?? []).map((item) => ({
            name: item.name,
            category: item.category,
            diet: item.diet,
            quantity: item.quantity,
            allergens: item.allergens,
          })),
          servings: donation.servings ?? null,
          estKg: donation.estKg ?? null,
          storage: donation.storage,
          safeUntil: donation.safeUntil,
          pickupWindow: donation.pickupWindow,
          city: donation.address?.city ?? null,
          location: matched ? fromPoint(donation.location) : null,
          address: matched ? (donation.address ?? null) : null,
        }
      : null,
  };
}

/** Admin view of an offer, with score and factors (admins only, decision 18). */
export function offerToAdminJSON(offer) {
  return {
    id: String(offer._id),
    donation: String(offer.donation),
    organization: String(offer.organization),
    recipientUser: String(offer.recipientUser),
    allocationRound: offer.allocationRound,
    attempt: offer.attempt,
    score: offer.score,
    factors: offer.factors,
    distanceKm: offer.distanceKm,
    status: offer.status,
    expiresAt: offer.expiresAt,
    respondedAt: offer.respondedAt ?? null,
    closedAt: offer.closedAt ?? null,
    closedReason: offer.closedReason ?? null,
    declineReason: offer.declineReason ?? null,
    declineNote: offer.declineNote ?? null,
    createdAt: offer.createdAt,
  };
}

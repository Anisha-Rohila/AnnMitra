import {
  AUTH_ERROR_CODES,
  DONATION_API_ERROR_CODES,
  DONATION_STATUS,
  EXPIRABLE_STATUSES,
  ROLES,
  USE_BY_CUTOFF_POLICIES,
  USER_STANDING,
  VERIFICATION_STATUS,
} from '@annmitra/shared';
import { fromPoint } from '../verification/verification.schema.js';

/*
 * Pure donation helpers for batch 4 (PHASE-4 §3, §5, §6). Nothing here reads the database,
 * writes audit entries or is mounted; the donation routes are not built yet (owner approval
 * pending, PHASE-4-PLAN batch 4).
 */

/**
 * Whether a user may post a donation (PHASE-4 §6, ADR-0014 D7). Returns the refusal as
 * `{ status, code }`, or `null` when eligible. The route will also run `authenticate`
 * (suspension, 403 `ACCOUNT_SUSPENDED`) and `requireVerifiedEmail`; this check repeats them so a
 * caller that forgets a middleware still fails closed.
 *
 * - Donor role only.
 * - Verified email.
 * - Not suspended.
 * - A donor linked to an organisation (a food business) needs it verified. A donor without an
 *   organisation posts as an individual.
 *
 * @param {{ role?: string, isEmailVerified?: boolean, standing?: string,
 *   organization?: unknown }} user
 * @param {{ verification?: { status?: string } } | null} [organization] the linked organisation,
 *   loaded by the caller; must be given when `user.organization` is set
 * @returns {{ status: number, code: string } | null}
 */
export function donorEligibility(user, organization = null) {
  if (!user || user.role !== ROLES.DONOR) {
    return { status: 403, code: AUTH_ERROR_CODES.FORBIDDEN };
  }
  if (user.standing !== USER_STANDING.ACTIVE) {
    return { status: 403, code: AUTH_ERROR_CODES.ACCOUNT_SUSPENDED };
  }
  if (user.isEmailVerified !== true) {
    return { status: 403, code: AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED };
  }
  if (user.organization !== null && user.organization !== undefined) {
    if (organization?.verification?.status !== VERIFICATION_STATUS.VERIFIED) {
      return { status: 403, code: DONATION_API_ERROR_CODES.ORGANIZATION_NOT_VERIFIED };
    }
  }
  return null;
}

/**
 * Whether a donation in an expirable status has passed its donor-declared use-by time. Expiry
 * happens at `safeUntil` exactly (PHASE-4 §7). Phase 5 widens it from `listed` to every
 * `EXPIRABLE_STATUSES` entry (ADR-0016 decisions 11 and 16). Pure. No sweeper is scheduled
 * (its audit entry is allowed by ADR-0015 D17).
 * @param {{ status?: string, safeUntil?: Date }} donation
 * @param {Date} now
 */
export function isDueForExpiry(donation, now) {
  return (
    EXPIRABLE_STATUSES.includes(donation?.status) &&
    donation.safeUntil instanceof Date &&
    donation.safeUntil.getTime() <= now.getTime()
  );
}

/**
 * The MongoDB filter for expiry's conditional update (PHASE-4 §7, ADR-0016 §7). Matching only
 * the expirable statuses makes expiry idempotent and safe with several instances: a document
 * already cancelled or expired never matches again. Callers wrap both operators in
 * `mongoose.trusted` (the Phase 0 `sanitizeFilter`).
 * @param {Date} now
 */
export function expiryFilter(now) {
  return { status: { $in: [...EXPIRABLE_STATUSES] }, safeUntil: { $lte: now } };
}

/**
 * Who may read a donation: its donor or an admin. Anyone else gets the same answer as for a
 * missing donation (404), so ids cannot be probed (PHASE-4 §6).
 * @param {{ donor?: unknown }} donation
 * @param {{ userId?: string, role?: string }} auth
 */
export function canReadDonation(donation, auth) {
  if (!donation || !auth) return false;
  if (auth.role === ROLES.ADMIN) return true;
  return auth.role === ROLES.DONOR && String(donation.donor) === String(auth.userId);
}

/** Only the donor may cancel (admins do not, PHASE-4 §6). */
export function canCancelDonation(donation, auth) {
  return !!donation && auth?.role === ROLES.DONOR && String(donation.donor) === String(auth.userId);
}

/**
 * The response shape of a donation. Photos are returned as ids only: never a storage key or a
 * URL (ADR-0015 D5). Internal fields (`__v`, photo keys) are never included.
 * @param {Record<string, any>} donation a lean document or a plain object
 */
export function donationToJSON(donation) {
  return {
    id: String(donation._id),
    donor: String(donation.donor),
    donorOrganization: donation.donorOrganization ? String(donation.donorOrganization) : null,
    items: donation.items ?? [],
    servings: donation.servings ?? null,
    estKg: donation.estKg ?? null,
    storage: donation.storage,
    preparedAt: donation.preparedAt ?? null,
    safeUntil: donation.safeUntil,
    pickupWindow: donation.pickupWindow,
    location: fromPoint(donation.location),
    address: donation.address ?? null,
    notes: donation.notes ?? null,
    temperatureC: donation.temperatureC ?? null,
    photos: (donation.photos ?? []).map((photo) => ({
      id: String(photo._id),
      width: photo.width,
      height: photo.height,
    })),
    declaration: donation.declaration
      ? { version: donation.declaration.version, acceptedAt: donation.declaration.acceptedAt }
      : null,
    status: donation.status,
    cancelledAt: donation.cancelledAt ?? null,
    expiredAt: donation.expiredAt ?? null,
    allocationRound: donation.allocationRound ?? 1,
    acceptedAt: donation.acceptedAt ?? null,
    createdAt: donation.createdAt,
  };
}

const EARTH_RADIUS_KM = 6371;

/**
 * Great-circle distance in km between two `{ lat, lng }` points.
 * @param {{ lat: number, lng: number }} a @param {{ lat: number, lng: number }} b
 */
export function distanceKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * The pilot service-area check (PHASE-4 §6): only when both `pilot.center` and
 * `pilot.serviceRadiusKm` are set; otherwise any location in India (already enforced by the
 * shared location schema) is accepted. Returns the error code or null.
 * @param {{ lat: number, lng: number }} location
 * @param {{ center?: { lat: number, lng: number } | null, serviceRadiusKm?: number | null }} pilot
 */
export function serviceAreaError(location, pilot) {
  const { center, serviceRadiusKm } = pilot ?? {};
  if (!center || typeof serviceRadiusKm !== 'number') return null;
  return distanceKm(location, center) <= serviceRadiusKm ? null : 'OUTSIDE_SERVICE_AREA';
}

export const MY_DONATIONS_PAGE_SIZE = 20;

/**
 * The server's single Use-by cut-off (ADR-0015 Q12, owner-approved 2026-12-22): an item is
 * refused from 00:00 Asia/Kolkata at the start of its Use-by date. A code constant, not an
 * environment variable or SystemConfig key, so no deployment setting can relax it
 * (PHASE-4-PLAN §7.2). `server.js` passes it as `useByCutoff` when the routes are wired (§20.3).
 */
export const USE_BY_CUTOFF = USE_BY_CUTOFF_POLICIES.START_OF_DAY;
const MAX_PAGE = 1000;

/**
 * Parse `GET /donations/mine` query parameters. Only plain strings are accepted, so query
 * objects such as `status[$ne]=x` are refused, never passed to MongoDB.
 * @param {Record<string, unknown>} query
 * @returns {{ ok: true, filter: { status?: string }, page: number } | { ok: false, code: string }}
 */
export function parseMyDonationsQuery(query = {}) {
  const unknown = Object.keys(query).find((key) => key !== 'status' && key !== 'page');
  if (unknown !== undefined) return { ok: false, code: 'VALIDATION_ERROR' };
  const { status, page } = query;
  const filter = {};
  if (status !== undefined) {
    if (typeof status !== 'string' || !Object.values(DONATION_STATUS).includes(status)) {
      return { ok: false, code: 'STATUS_INVALID' };
    }
    filter.status = status;
  }
  let pageNumber = 1;
  if (page !== undefined) {
    if (typeof page !== 'string' || !/^[1-9]\d{0,3}$/.test(page) || Number(page) > MAX_PAGE) {
      return { ok: false, code: 'PAGE_INVALID' };
    }
    pageNumber = Number(page);
  }
  return { ok: true, filter, page: pageNumber };
}

/**
 * `Idempotency-Key` header: 8–64 characters of `[A-Za-z0-9_-]` (a UUID fits). Absent → null;
 * malformed → undefined, which the route refuses.
 * @param {unknown} value
 */
export function parseIdempotencyKey(value) {
  if (value === undefined) return null;
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : undefined;
}

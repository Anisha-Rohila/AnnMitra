import { REFRESH_ABSOLUTE_TTL_MS, REFRESH_SLIDING_TTL_MS } from '@annmitra/shared';

/*
 * Session and cookie lifetime maths (PHASE-1 §5.1, ADR-0013 §1 and §9). The 7-day and
 * 30-day values are shared constants, not configuration.
 */

/**
 * Lifetimes of a new session family created at `loginTime`.
 * @param {Date} loginTime
 * @returns {{ absoluteExpiresAt: Date, expiresAt: Date }}
 */
export function newFamilyLifetimes(loginTime) {
  const absoluteExpiresAt = new Date(loginTime.getTime() + REFRESH_ABSOLUTE_TTL_MS);
  return { absoluteExpiresAt, expiresAt: refreshExpiresAt(loginTime, absoluteExpiresAt) };
}

/**
 * Expiry of a refresh token issued at `issuedAt`: min(issuedAt + 7 days, absoluteExpiresAt).
 * @param {Date} issuedAt
 * @param {Date} absoluteExpiresAt
 */
export function refreshExpiresAt(issuedAt, absoluteExpiresAt) {
  const sliding = issuedAt.getTime() + REFRESH_SLIDING_TTL_MS;
  return new Date(Math.min(sliding, absoluteExpiresAt.getTime()));
}

/**
 * `Max-Age` of a persistent refresh cookie: the token's remaining server-side lifetime,
 * floor((expiresAt − now) / 1 s), never negative.
 * @param {Date} expiresAt
 * @param {Date} now
 */
export function persistentCookieMaxAgeSeconds(expiresAt, now) {
  return Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
}

import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from '@annmitra/shared';
/** Opaque refresh tokens are 43 characters; anything far longer is not ours. */
const REFRESH_TOKEN_MAX_LENGTH = 512;

/**
 * Attributes shared by setting and clearing (PHASE-1 §5.1): HttpOnly, `Path=/api/v1/auth`,
 * no `Domain` (host-only), the configured `SameSite`, and `Secure` when enabled.
 * @param {{ secure: boolean, sameSite: 'lax' | 'strict' }} cookieConfig
 */
function baseAttributes(cookieConfig) {
  return {
    httpOnly: true,
    path: REFRESH_COOKIE_PATH,
    secure: cookieConfig.secure,
    sameSite: cookieConfig.sameSite,
  };
}

/**
 * Set the refresh cookie for a session document.
 * - `persistent: false` ("Remember me" off): a browser-session cookie, no Max-Age/Expires.
 * - `persistent: true`: Max-Age = the token's remaining server-side lifetime, and
 *   Expires = `expiresAt`. Never beyond 7 days or the absolute limit.
 * @param {import('express').Response} res
 * @param {string} token raw refresh token
 * @param {{ persistent: boolean, expiresAt: Date }} session
 * @param {{ secure: boolean, sameSite: 'lax' | 'strict' }} cookieConfig
 * @param {Date} [now]
 */
export function setRefreshCookie(res, token, session, cookieConfig, now = new Date()) {
  const attributes = baseAttributes(cookieConfig);
  if (session.persistent) {
    // Express writes Max-Age = floor(maxAge / 1000), which is
    // persistentCookieMaxAgeSeconds(expiresAt, now), and Expires = now + maxAge = expiresAt.
    attributes.maxAge = Math.max(0, session.expiresAt.getTime() - now.getTime());
  }
  res.cookie(REFRESH_COOKIE_NAME, token, attributes);
}

/**
 * Clear the refresh cookie (logout, revocation, any refresh 401).
 * @param {import('express').Response} res
 * @param {{ secure: boolean, sameSite: 'lax' | 'strict' }} cookieConfig
 */
export function clearRefreshCookie(res, cookieConfig) {
  res.clearCookie(REFRESH_COOKIE_NAME, baseAttributes(cookieConfig));
}

/**
 * The refresh token from the request's cookie, or null when absent or implausible.
 * @param {import('express').Request} req
 */
export function readRefreshCookie(req) {
  const value = req.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof value !== 'string' || value.length === 0) return null;
  if (value.length > REFRESH_TOKEN_MAX_LENGTH) return null;
  return value;
}

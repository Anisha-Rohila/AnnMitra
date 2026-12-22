import { createHash } from 'node:crypto';
import { MemoryStore, ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AUTH_ERROR_CODES, normalizeEmail } from '@annmitra/shared';

/**
 * Rate limiters (PHASE-1 §7, ADR-0013 §4). Every key is SHA-256 hashed before it reaches
 * the store, so no raw email or IP is held in memory. IPv6 clients are grouped by their /56
 * prefix (express-rate-limit's `ipKeyGenerator`), because one IPv6 user usually controls a
 * whole prefix.
 *
 * Limitation (PHASE-1 §4): the stores are in memory and per process, so production runs a
 * single API instance until a shared store is chosen by a later ADR.
 */

/** @param {...string} parts */
function hashedKey(...parts) {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex');
}

/** @param {import('express').Request} req */
function clientIp(req) {
  return ipKeyGenerator(req.ip ?? '');
}

/** The normalised email of the raw body, or '' (rate limits run before validation). */
function bodyEmail(req) {
  const email = req.body?.email;
  return typeof email === 'string' ? normalizeEmail(email) : '';
}

/** @type {import('express-rate-limit').Options['handler']} */
function tooManyRequests(req, res) {
  res.status(429).json({ error: { code: AUTH_ERROR_CODES.RATE_LIMITED } });
}

/**
 * @param {{ windowMinutes: number, loginPerAccount: number, authPerIp: number,
 *   emailActionsPerAccount: number, changePasswordPerUser: number, apiPerIp: number,
 *   uploadsPerUser: number }} limits
 */
export function createRateLimiters(limits) {
  const windowMs = limits.windowMinutes * 60 * 1000;
  const stores = {
    api: new MemoryStore(),
    authIp: new MemoryStore(),
    loginAccount: new MemoryStore(),
    emailAction: new MemoryStore(),
    changePassword: new MemoryStore(),
    uploads: new MemoryStore(),
  };

  const limiter = (name, limit, keyGenerator, extra = {}) =>
    rateLimit({
      windowMs,
      limit,
      store: stores[name],
      keyGenerator,
      handler: tooManyRequests,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      ...extra,
    });

  return {
    stores,
    // All of /api/v1 per IP, refresh included. Never mounted on /api/health.
    api: limiter('api', limits.apiPerIp, (req) => hashedKey('api', clientIp(req))),
    // Register, login, verify, resend, forgot and reset per IP (sized for campus NAT).
    authIp: limiter('authIp', limits.authPerIp, (req) => hashedKey('auth', clientIp(req))),
    // Failed logins per IP + normalised email. Successful logins are not counted.
    loginAccount: limiter(
      'loginAccount',
      limits.loginPerAccount,
      (req) => hashedKey('login', clientIp(req), bodyEmail(req)),
      { skipSuccessfulRequests: true },
    ),
    // Resend-verification and forgot-password per IP + normalised email (shared count).
    emailAction: limiter('emailAction', limits.emailActionsPerAccount, (req) =>
      hashedKey('email-action', clientIp(req), bodyEmail(req)),
    ),
    // Change-password attempts per user id; runs after `authenticate`.
    changePassword: limiter('changePassword', limits.changePasswordPerUser, (req) =>
      hashedKey('change-password', req.auth.userId),
    ),
    // Document uploads per user id (PHASE-3 §7); runs after `authenticate`.
    uploads: limiter('uploads', limits.uploadsPerUser, (req) =>
      hashedKey('uploads', req.auth.userId),
    ),
  };
}

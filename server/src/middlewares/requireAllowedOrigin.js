import { AUTH_ERROR_CODES } from '@annmitra/shared';
import { AppError } from '../utils/AppError.js';

/**
 * CSRF defence for cookie-authenticated routes (refresh, logout, change-password;
 * ADR-0013 §7, PHASE-1 §4). The request must carry an `Origin` header that exactly matches
 * an allowlisted origin. A missing `Origin` is refused too, because browsers send it on
 * every cross-origin POST and same-origin POST from `fetch`.
 *
 * @param {readonly string[]} allowedOrigins canonical origins from `CLIENT_ORIGIN`
 * @returns {import('express').RequestHandler} 403 `ORIGIN_NOT_ALLOWED` on mismatch
 */
export function requireAllowedOrigin(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return function checkOrigin(req, res, next) {
    const origin = req.get('origin');
    if (origin === undefined || !allowed.has(origin)) {
      next(new AppError(403, AUTH_ERROR_CODES.ORIGIN_NOT_ALLOWED));
      return;
    }
    next();
  };
}

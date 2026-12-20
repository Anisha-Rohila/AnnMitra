import { ALL_ROLES, AUTH_ERROR_CODES } from '@annmitra/shared';
import { AppError } from '../utils/AppError.js';

/**
 * Route-level role gate (ADR-0003, first of two layers; ownership is checked in services).
 * Uses `req.auth.role`, which `authenticate` loaded from the database (D14). Must run after
 * `authenticate`.
 * @param {...string} roles allowed roles
 * @returns {import('express').RequestHandler} 403 FORBIDDEN for any other role
 */
export function authorize(...roles) {
  if (roles.length === 0 || roles.some((role) => !ALL_ROLES.includes(role))) {
    throw new Error('authorize() needs one or more known roles');
  }
  const allowed = new Set(roles);
  return function checkRole(req, res, next) {
    if (!req.auth) throw new AppError(401, AUTH_ERROR_CODES.AUTH_REQUIRED);
    if (!allowed.has(req.auth.role)) throw new AppError(403, AUTH_ERROR_CODES.FORBIDDEN);
    next();
  };
}

/**
 * Guard for sensitive routes added by later phases (D9): unverified users can log in, but
 * these routes return 403 EMAIL_NOT_VERIFIED. Must run after `authenticate`.
 * @type {import('express').RequestHandler}
 */
export function requireVerifiedEmail(req, res, next) {
  if (!req.auth) throw new AppError(401, AUTH_ERROR_CODES.AUTH_REQUIRED);
  if (!req.auth.user.isEmailVerified) {
    throw new AppError(403, AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED);
  }
  next();
}

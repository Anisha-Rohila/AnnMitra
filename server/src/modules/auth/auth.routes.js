import express from 'express';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  VALIDATION_CODES,
} from '@annmitra/shared';
import { validate } from '../../middlewares/validate.js';
import { requireAllowedOrigin } from '../../middlewares/requireAllowedOrigin.js';
import { createAuthController } from './auth.controller.js';

/**
 * `/api/v1/auth` (PHASE-1 §5). The general per-IP API limit is applied to all of `/api/v1`
 * in app.js; the limits below are the auth-specific ones (§7).
 *
 * @param {{
 *   registration: ReturnType<import('./auth.service.js').createAuthService>,
 *   credentials: ReturnType<import('./credentials.service.js').createCredentialsService>,
 *   authenticate: import('express').RequestHandler,
 *   limiters: ReturnType<import('../../middlewares/rateLimits.js').createRateLimiters>,
 *   config: { clientOrigins: readonly string[], cookie: { secure: boolean, sameSite: string } },
 * }} deps
 */
export function createAuthRouter({ registration, credentials, authenticate, limiters, config }) {
  const controller = createAuthController({ registration, credentials, cookie: config.cookie });
  const origin = requireAllowedOrigin(config.clientOrigins);
  const router = express.Router();

  router.post('/register', limiters.authIp, validate(registerSchema), controller.register);
  router.post(
    '/verify-email',
    limiters.authIp,
    validate(verifyEmailSchema),
    controller.verifyEmail,
  );
  router.post(
    '/resend-verification',
    limiters.authIp,
    limiters.emailAction,
    validate(resendVerificationSchema),
    controller.resendVerification,
  );

  router.post(
    '/login',
    limiters.authIp,
    limiters.loginAccount,
    validate(loginSchema),
    controller.login,
  );
  router.post('/refresh', origin, controller.refresh);
  router.post('/logout', origin, controller.logout);
  router.post('/logout-all', authenticate, controller.logoutAll);
  router.get('/me', authenticate, controller.me);

  router.post(
    '/change-password',
    authenticate,
    origin,
    limiters.changePassword,
    validate(changePasswordSchema, { topLevelCodes: [VALIDATION_CODES.PASSWORD_UNCHANGED] }),
    controller.changePassword,
  );
  router.post(
    '/forgot-password',
    limiters.authIp,
    limiters.emailAction,
    validate(forgotPasswordSchema),
    controller.forgotPassword,
  );
  router.post(
    '/reset-password',
    limiters.authIp,
    validate(resetPasswordSchema),
    controller.resetPassword,
  );

  router.get('/sessions', authenticate, controller.listSessions);
  router.delete('/sessions/:id', authenticate, controller.revokeSession);

  return router;
}

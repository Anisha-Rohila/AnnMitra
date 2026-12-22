import { ACCESS_TOKEN_TTL_SECONDS, AUTH_ERROR_CODES, AUTH_RESPONSE_STATUS } from '@annmitra/shared';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refreshCookie.js';
import {
  listSessions,
  logoutAll,
  logoutByRefreshToken,
  revokeOwnSession,
  rotateRefreshToken,
} from './session.service.js';
import { AppError } from '../../utils/AppError.js';

/**
 * HTTP handlers for `/api/v1/auth` (PHASE-1 §5). Request bodies have already been parsed by
 * `validate()`, so unknown keys (a client-sent `role`, `isEmailVerified`, `standing`) are
 * gone (D14).
 *
 * @param {{
 *   registration: ReturnType<import('./auth.service.js').createAuthService>,
 *   credentials: ReturnType<import('./credentials.service.js').createCredentialsService>,
 *   cookie: { secure: boolean, sameSite: 'lax' | 'strict' },
 * }} deps
 */
export function createAuthController({ registration, credentials, cookie }) {
  /** The one neutral answer for register and resend-verification (D8, decision B6). */
  const neutral = (res) => res.status(202).json({ status: AUTH_RESPONSE_STATUS.VERIFICATION_SENT });

  /** Request context for services: the client IP and its user agent. */
  const context = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });

  return {
    async register(req, res) {
      await registration.register(req.body, context(req));
      neutral(res);
    },

    async verifyEmail(req, res) {
      await registration.verifyEmail(req.body, context(req));
      res.status(200).json({ status: AUTH_RESPONSE_STATUS.VERIFIED });
    },

    async resendVerification(req, res) {
      await registration.resendVerification(req.body);
      neutral(res);
    },

    async login(req, res) {
      const result = await credentials.login(req.body, context(req));
      setRefreshCookie(res, result.refreshToken, result.session, cookie);
      res.status(200).json({
        accessToken: result.accessToken,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: result.user.toJSON(),
      });
    },

    async refresh(req, res) {
      const token = readRefreshCookie(req);
      try {
        if (!token)
          throw Object.assign(new AppError(401, AUTH_ERROR_CODES.REFRESH_INVALID), {
            clearCookie: true,
          });
        const result = await rotateRefreshToken(token, context(req));
        setRefreshCookie(res, result.token, result.session, cookie);
        res.status(200).json({
          accessToken: credentials.accessTokenForSession(result.user, result.session),
          expiresIn: ACCESS_TOKEN_TTL_SECONDS,
          user: result.user.toJSON(),
        });
      } catch (error) {
        // Every refresh 401, and the suspended 403, clears the cookie (PHASE-1 §5).
        if (error?.clearCookie) clearRefreshCookie(res, cookie);
        throw error;
      }
    },

    async logout(req, res) {
      await logoutByRefreshToken(readRefreshCookie(req));
      clearRefreshCookie(res, cookie);
      res.status(204).end();
    },

    async logoutAll(req, res) {
      await logoutAll({ userId: req.auth.userId, ip: req.ip });
      clearRefreshCookie(res, cookie);
      res.status(204).end();
    },

    me(req, res) {
      res.status(200).json({ user: req.auth.user.toJSON() });
    },

    async changePassword(req, res) {
      const result = await credentials.changePassword(req.auth, req.body, context(req));
      setRefreshCookie(res, result.refreshToken, result.session, cookie);
      res
        .status(200)
        .json({ accessToken: result.accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS });
    },

    async forgotPassword(req, res) {
      await credentials.forgotPassword(req.body);
      res.status(202).end();
    },

    async resetPassword(req, res) {
      await credentials.resetPassword(req.body, context(req));
      res.status(204).end();
    },

    async listSessions(req, res) {
      const sessions = await listSessions({
        userId: req.auth.userId,
        currentFamilyId: req.auth.sessionFamilyId,
      });
      res.status(200).json({ sessions });
    },

    async revokeSession(req, res) {
      const { current } = await revokeOwnSession({
        userId: req.auth.userId,
        familyId: req.params.id,
        currentFamilyId: req.auth.sessionFamilyId,
        ip: req.ip,
      });
      if (current) clearRefreshCookie(res, cookie);
      res.status(204).end();
    },
  };
}

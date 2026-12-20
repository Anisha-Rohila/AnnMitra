import { AUTH_ERROR_CODES, USER_STANDING } from '@annmitra/shared';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../modules/auth/accessToken.js';
import { findActiveSession } from '../modules/auth/session.service.js';
import { User } from '../modules/users/user.model.js';

const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)$/;

/**
 * `authenticate` (ADR-0013 §6): verify the HS256 access token from `Authorization: Bearer`,
 * then load the session family's active document and the user on every request, so
 * logout, revocation, password change, reuse detection and suspension apply at once.
 *
 * Sets `req.auth = { user, userId, role, sessionFamilyId, session }`. The role is the one
 * stored in the database, never the token's claim (D14).
 *
 * - missing, malformed, expired, wrongly signed or non-HS256 token, an ended session or a
 *   deleted user: 401 AUTH_REQUIRED;
 * - a suspended user: 403 ACCOUNT_SUSPENDED.
 *
 * @param {{ jwtAccessSecret: string }} config
 */
export function createAuthenticate({ jwtAccessSecret }) {
  return async function authenticate(req, res, next) {
    const required = () => new AppError(401, AUTH_ERROR_CODES.AUTH_REQUIRED);

    const match = BEARER.exec(req.get('authorization') ?? '');
    if (!match) throw required();

    const claims = verifyAccessToken(match[1], jwtAccessSecret);
    if (!claims) throw required();

    const session = await findActiveSession(claims.sessionFamilyId, claims.userId);
    if (!session) throw required();

    const user = await User.findById(claims.userId);
    if (!user) throw required();
    if (user.standing === USER_STANDING.SUSPENDED) {
      throw new AppError(403, AUTH_ERROR_CODES.ACCOUNT_SUSPENDED);
    }

    req.auth = {
      user,
      userId: String(user._id),
      role: user.role,
      sessionFamilyId: String(session.familyId),
      session,
    };
    next();
  };
}

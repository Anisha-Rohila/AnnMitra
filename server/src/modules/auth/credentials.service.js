import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import {
  AUTH_ERROR_CODES,
  AUTH_TOKEN_PURPOSE,
  PASSWORD_RESET_TTL_MS,
  SESSION_REVOKED_REASON,
  USER_STANDING,
} from '@annmitra/shared';
import { User } from '../users/user.model.js';
import { AuthToken } from './authToken.model.js';
import { recordAudit, recordAuditBestEffort } from '../audit/audit.service.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
  AUDIT_UNKNOWN_ENTITY_ID,
} from '../audit/audit.constants.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from './password.js';
import { generateToken, hashToken } from './tokens.js';
import { signAccessToken } from './accessToken.js';
import { createSessionFamily, revokeAllSessions } from './session.service.js';
import { passwordChangedNotice, passwordResetEmail } from './auth.emails.js';
import { EMAIL_COOLDOWN_KINDS } from './emailCooldown.js';

/** Fixed labels for email logs. */
export const CREDENTIAL_EMAIL_KINDS = Object.freeze({
  PASSWORD_RESET: 'password_reset',
  PASSWORD_CHANGED: 'password_changed',
});

/**
 * Login, change-password, forgot-password and reset-password (PHASE-1 §5; ADR-0013 §3).
 *
 * @param {{
 *   config: { appBaseUrl: string, bcryptRounds: number, jwtAccessSecret: string },
 *   emailSender: ReturnType<import('./backgroundSend.js').createBackgroundSender>,
 *   cooldown: ReturnType<import('./emailCooldown.js').createEmailCooldown>,
 *   logger: import('pino').Logger,
 * }} deps
 */
export function createCredentialsService({ config, emailSender, cooldown, logger }) {
  /**
   * A bcrypt hash of a random value at the configured cost. Comparing against it when the
   * email is unknown makes both login failures take the same time (PHASE-1 §4).
   */
  const dummyHashPromise = bcrypt.hash(randomBytes(32).toString('hex'), config.bcryptRounds);
  const dummyHash = () => dummyHashPromise;

  /** @param {import('mongoose').Document} user @param {string} sessionFamilyId */
  const accessTokenFor = (user, sessionFamilyId) =>
    signAccessToken(
      { userId: String(user._id), sessionFamilyId: String(sessionFamilyId), role: user.role },
      config.jwtAccessSecret,
    );

  /**
   * `POST /auth/login`. Email and password only (D12); a client-sent role was stripped by
   * the schema (D14). Unverified users may log in (D9).
   * @param {{ email: string, password: string, rememberMe: boolean }} body
   * @param {{ ip: string, userAgent?: string }} context
   * @throws {AppError} 401 INVALID_CREDENTIALS (unknown email and wrong password alike),
   *   403 ACCOUNT_SUSPENDED
   */
  async function login({ email, password, rememberMe }, { ip, userAgent }) {
    const user = await User.findOne({ email }).select('+passwordHash');
    const matches = await bcrypt.compare(password, user ? user.passwordHash : await dummyHash());

    if (!user || !matches) {
      // A failed audit write must not change the 401 (decision A5).
      await recordAuditBestEffort(
        {
          action: AUDIT_ACTIONS.LOGIN_FAILED,
          entity: AUDIT_ENTITIES.USER,
          entityId: user ? user._id : AUDIT_UNKNOWN_ENTITY_ID,
          ip,
        },
        { logger },
      );
      throw new AppError(401, AUTH_ERROR_CODES.INVALID_CREDENTIALS);
    }
    // Checked only after the password, so a wrong password never reveals suspension.
    if (user.standing === USER_STANDING.SUSPENDED) {
      throw new AppError(403, AUTH_ERROR_CODES.ACCOUNT_SUSPENDED);
    }

    let created;
    await mongoose.connection.transaction(async (dbSession) => {
      created = await createSessionFamily(
        { userId: user._id, persistent: rememberMe, userAgent, ip },
        dbSession,
      );
      await recordAudit(
        {
          action: AUDIT_ACTIONS.LOGIN_SUCCEEDED,
          entity: AUDIT_ENTITIES.USER,
          entityId: user._id,
          actor: user._id,
          after: { persistent: rememberMe },
          ip,
        },
        { session: dbSession },
      );
    });

    return {
      user,
      accessToken: accessTokenFor(user, created.session.familyId),
      refreshToken: created.token,
      session: created.session,
    };
  }

  /**
   * `POST /auth/refresh` helper: an access token for a rotated session.
   * @param {import('mongoose').Document} user
   * @param {import('mongoose').Document} session
   */
  function accessTokenForSession(user, session) {
    return accessTokenFor(user, session.familyId);
  }

  /**
   * `POST /auth/change-password` (ADR-0013 §3): verify the current password, then in one
   * transaction store the new hash, revoke every session (including this device's family),
   * delete outstanding password-reset links, and open a brand-new family for this device
   * that keeps its "Remember me" choice.
   *
   * The hash is replaced only if it is still the one the current password was checked
   * against. A concurrent change that commits first therefore makes this one fail with
   * INVALID_CURRENT_PASSWORD instead of silently overwriting it.
   * @param {{ userId: string, session: { persistent: boolean } }} auth from `authenticate`
   * @param {{ currentPassword: string, newPassword: string }} body
   * @param {{ ip: string, userAgent?: string }} context
   * @throws {AppError} 400 INVALID_CURRENT_PASSWORD (nothing changes)
   */
  async function changePassword(auth, { currentPassword, newPassword }, { ip, userAgent }) {
    const user = await User.findById(auth.userId).select('+passwordHash');
    if (!user) throw new AppError(401, AUTH_ERROR_CODES.AUTH_REQUIRED);
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new AppError(400, AUTH_ERROR_CODES.INVALID_CURRENT_PASSWORD);
    }
    const passwordHash = await hashPassword(newPassword, config.bcryptRounds);

    let created;
    await mongoose.connection.transaction(async (dbSession) => {
      const now = new Date();
      const updated = await User.updateOne(
        { _id: user._id, passwordHash: user.passwordHash },
        { $set: { passwordHash, passwordChangedAt: now } },
        { session: dbSession },
      );
      if (updated.matchedCount !== 1) {
        throw new AppError(400, AUTH_ERROR_CODES.INVALID_CURRENT_PASSWORD);
      }
      // A reset link requested before the change must not undo it.
      await AuthToken.deleteMany(
        { user: user._id, purpose: AUTH_TOKEN_PURPOSE.PASSWORD_RESET, consumedAt: null },
        { session: dbSession },
      );
      await revokeAllSessions(user._id, SESSION_REVOKED_REASON.PASSWORD_CHANGED, dbSession, now);
      created = await createSessionFamily(
        { userId: user._id, persistent: auth.session.persistent, userAgent, ip, now },
        dbSession,
      );
      await recordAudit(
        {
          action: AUDIT_ACTIONS.PASSWORD_CHANGED,
          entity: AUDIT_ENTITIES.USER,
          entityId: user._id,
          actor: user._id,
          ip,
        },
        { session: dbSession },
      );
    });

    emailSender.send(
      { to: user.email, ...passwordChangedNotice({ name: user.name }) },
      CREDENTIAL_EMAIL_KINDS.PASSWORD_CHANGED,
    );

    return {
      accessToken: accessTokenFor(user, created.session.familyId),
      refreshToken: created.token,
      session: created.session,
    };
  }

  /**
   * `POST /auth/forgot-password`. Returns nothing: the caller always answers the same 202.
   * Only an existing account within its email cooldown gets a token. When suppressed, no
   * token is issued and an earlier link keeps working.
   * @param {{ email: string }} body
   */
  async function forgotPassword({ email }) {
    const user = await User.findOne({ email }, { name: 1, email: 1 });
    if (!user) return;
    if (!cooldown.tryReserve(EMAIL_COOLDOWN_KINDS.PASSWORD_RESET, email)) return;

    const token = generateToken();
    await mongoose.connection.transaction(async (dbSession) => {
      // Issuing a new token invalidates earlier unconsumed ones (PHASE-1 §6).
      await AuthToken.deleteMany(
        { user: user._id, purpose: AUTH_TOKEN_PURPOSE.PASSWORD_RESET, consumedAt: null },
        { session: dbSession },
      );
      await AuthToken.create(
        [
          {
            user: user._id,
            purpose: AUTH_TOKEN_PURPOSE.PASSWORD_RESET,
            tokenHash: hashToken(token),
            expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
          },
        ],
        { session: dbSession },
      );
    });

    emailSender.send(
      {
        to: user.email,
        ...passwordResetEmail({ name: user.name, token, appBaseUrl: config.appBaseUrl }),
      },
      CREDENTIAL_EMAIL_KINDS.PASSWORD_RESET,
    );
  }

  /**
   * `POST /auth/reset-password`: consume the single-use token, store the new hash, revoke
   * every session and audit, all in one transaction.
   * @param {{ token: string, newPassword: string }} body
   * @param {{ ip: string }} context
   * @throws {AppError} 400 TOKEN_INVALID_OR_EXPIRED
   */
  async function resetPassword({ token, newPassword }, { ip }) {
    const tokenHash = hashToken(token);
    const usableToken = () => ({
      tokenHash,
      purpose: AUTH_TOKEN_PURPOSE.PASSWORD_RESET,
      consumedAt: null,
      expiresAt: mongoose.trusted({ $gt: new Date() }),
    });
    // Cheap pre-check, so unknown or expired tokens cost no bcrypt work. The atomic consume
    // in the transaction below remains the authority.
    if (!(await AuthToken.exists(usableToken()))) {
      throw new AppError(400, AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
    }
    // Hashed before the transaction: bcrypt is slow and must not hold a transaction open.
    const passwordHash = await hashPassword(newPassword, config.bcryptRounds);
    let reset = false;

    await mongoose.connection.transaction(async (dbSession) => {
      reset = false;
      const now = new Date();
      const consumed = await AuthToken.findOneAndUpdate(
        usableToken(),
        { $set: { consumedAt: now } },
        { session: dbSession },
      );
      if (!consumed) return;

      const updated = await User.updateOne(
        { _id: consumed.user },
        { $set: { passwordHash, passwordChangedAt: now } },
        { session: dbSession },
      );
      // The token outlived its user: abort, so the token is not consumed either.
      if (updated.matchedCount !== 1) {
        throw new AppError(400, AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
      }
      await AuthToken.deleteMany(
        { user: consumed.user, purpose: AUTH_TOKEN_PURPOSE.PASSWORD_RESET, consumedAt: null },
        { session: dbSession },
      );
      await revokeAllSessions(consumed.user, SESSION_REVOKED_REASON.PASSWORD_RESET, dbSession, now);
      await recordAudit(
        {
          action: AUDIT_ACTIONS.PASSWORD_RESET,
          entity: AUDIT_ENTITIES.USER,
          entityId: consumed.user,
          actor: consumed.user,
          ip,
        },
        { session: dbSession },
      );
      reset = true;
    });

    if (!reset) throw new AppError(400, AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
  }

  return { login, accessTokenForSession, changePassword, forgotPassword, resetPassword };
}

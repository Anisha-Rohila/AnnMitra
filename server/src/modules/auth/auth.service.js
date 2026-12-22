import mongoose from 'mongoose';
import { AUTH_ERROR_CODES, AUTH_TOKEN_PURPOSE, EMAIL_VERIFICATION_TTL_MS } from '@annmitra/shared';
import { User } from '../users/user.model.js';
import { AuthToken } from './authToken.model.js';
import { recordAudit } from '../audit/audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { AppError } from '../../utils/AppError.js';
import { duplicateRegistrationNotice, verificationEmail } from './auth.emails.js';
import { EMAIL_COOLDOWN_KINDS } from './emailCooldown.js';
import { hashPassword } from './password.js';
import { generateToken, hashToken } from './tokens.js';

/** Fixed labels for email logs (never the recipient). */
export const EMAIL_KINDS = Object.freeze({
  VERIFICATION: 'verification',
  DUPLICATE_NOTICE: 'duplicate_notice',
});

/** @param {unknown} error */
function isDuplicateEmailError(error) {
  return (
    error?.code === 11000 &&
    (error.keyPattern?.email !== undefined || error.keyValue?.email !== undefined)
  );
}

/**
 * Registration and email verification (PHASE-1 §5, milestone 1.5).
 *
 * @param {{
 *   config: { appBaseUrl: string, bcryptRounds: number },
 *   emailSender: ReturnType<import('./backgroundSend.js').createBackgroundSender>,
 *   cooldown: ReturnType<import('./emailCooldown.js').createEmailCooldown>,
 * }} deps
 */
export function createAuthService({ config, emailSender, cooldown }) {
  /** @param {string} email normalised */
  function notifyExistingOwner(email) {
    // Atomic check-and-reserve: concurrent duplicates send at most one notice (B7).
    if (!cooldown.tryReserve(EMAIL_COOLDOWN_KINDS.DUPLICATE_NOTICE, email)) return;
    emailSender.send({ to: email, ...duplicateRegistrationNotice() }, EMAIL_KINDS.DUPLICATE_NOTICE);
  }

  /**
   * @param {{ user: mongoose.Types.ObjectId, session: mongoose.ClientSession }} input
   * @returns {Promise<string>} the raw token, to email; only its hash is stored
   */
  async function issueVerificationToken({ user, session }) {
    const token = generateToken();
    await AuthToken.create(
      [
        {
          user,
          purpose: AUTH_TOKEN_PURPOSE.EMAIL_VERIFICATION,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
        },
      ],
      { session },
    );
    return token;
  }

  /**
   * `POST /auth/register`. Returns nothing: the caller always answers the same 202 (D8).
   * @param {{ name: string, email: string, phone: string, password: string, role: string,
   *   partnerType?: string, language: string }} body parsed by `registerSchema`
   * @param {{ ip: string }} context
   */
  async function register(body, { ip }) {
    // Always hash, also for a duplicate, so both answers take about the same time.
    const passwordHash = await hashPassword(body.password, config.bcryptRounds);

    if (await User.exists({ email: body.email })) {
      notifyExistingOwner(body.email);
      return;
    }

    let created;
    let token;
    try {
      await mongoose.connection.transaction(async (session) => {
        const [user] = await User.create(
          [
            {
              name: body.name,
              email: body.email,
              phone: body.phone,
              passwordHash,
              role: body.role,
              partnerType: body.partnerType,
              language: body.language,
              passwordChangedAt: new Date(),
            },
          ],
          { session },
        );
        token = await issueVerificationToken({ user: user._id, session });
        await recordAudit(
          {
            action: AUDIT_ACTIONS.USER_REGISTERED,
            entity: AUDIT_ENTITIES.USER,
            entityId: user._id,
            actor: user._id,
            after: { role: user.role, partnerType: user.partnerType, language: user.language },
            ip,
          },
          { session },
        );
        created = user;
      });
    } catch (error) {
      // A concurrent registration won the race for this email.
      if (isDuplicateEmailError(error)) {
        notifyExistingOwner(body.email);
        return;
      }
      throw error;
    }

    emailSender.send(
      {
        to: created.email,
        ...verificationEmail({ name: created.name, token, appBaseUrl: config.appBaseUrl }),
      },
      EMAIL_KINDS.VERIFICATION,
    );
  }

  /**
   * `POST /auth/verify-email`. Consumes the token atomically with the user update and the
   * audit entry.
   * @param {{ token: string }} body
   * @param {{ ip: string }} context
   * @throws {AppError} 400 `TOKEN_INVALID_OR_EXPIRED`
   */
  async function verifyEmail({ token }, { ip }) {
    const now = new Date();
    let verified = false;
    await mongoose.connection.transaction(async (session) => {
      verified = false;
      const consumed = await AuthToken.findOneAndUpdate(
        {
          tokenHash: hashToken(token),
          purpose: AUTH_TOKEN_PURPOSE.EMAIL_VERIFICATION,
          consumedAt: null,
          // `trusted`: sanitizeFilter (Phase 0) would otherwise neutralise `$gt`.
          expiresAt: mongoose.trusted({ $gt: now }),
        },
        { $set: { consumedAt: now } },
        { session },
      );
      if (!consumed) return;

      const before = await User.findOneAndUpdate(
        { _id: consumed.user },
        { $set: { isEmailVerified: true } },
        { session, projection: { isEmailVerified: 1 } },
      );
      // The token outlived its user: abort, so the token is not consumed either.
      if (!before) throw new AppError(400, AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);

      if (!before.isEmailVerified) {
        await recordAudit(
          {
            action: AUDIT_ACTIONS.USER_EMAIL_VERIFIED,
            entity: AUDIT_ENTITIES.USER,
            entityId: consumed.user,
            actor: consumed.user,
            before: { isEmailVerified: false },
            after: { isEmailVerified: true },
            ip,
          },
          { session },
        );
      }
      verified = true;
    });
    if (!verified) throw new AppError(400, AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
  }

  /**
   * `POST /auth/resend-verification`. Returns nothing: the caller always answers 202.
   * Only an existing, unverified account inside its cooldown allowance gets a new token.
   * When suppressed, no token is issued and existing tokens stay valid.
   * @param {{ email: string }} body
   */
  async function resendVerification({ email }) {
    const user = await User.findOne({ email }, { name: 1, email: 1, isEmailVerified: 1 });
    if (!user || user.isEmailVerified) return;
    if (!cooldown.tryReserve(EMAIL_COOLDOWN_KINDS.VERIFICATION_RESEND, email)) return;

    let token;
    await mongoose.connection.transaction(async (session) => {
      // Issuing a new token invalidates earlier unconsumed ones (PHASE-1 §6).
      await AuthToken.deleteMany(
        { user: user._id, purpose: AUTH_TOKEN_PURPOSE.EMAIL_VERIFICATION, consumedAt: null },
        { session },
      );
      token = await issueVerificationToken({ user: user._id, session });
    });

    emailSender.send(
      {
        to: user.email,
        ...verificationEmail({ name: user.name, token, appBaseUrl: config.appBaseUrl }),
      },
      EMAIL_KINDS.VERIFICATION,
    );
  }

  return { register, verifyEmail, resendVerification };
}

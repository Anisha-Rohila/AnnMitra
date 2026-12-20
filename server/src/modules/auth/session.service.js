import mongoose from 'mongoose';
import {
  AUTH_ERROR_CODES,
  REFRESH_ABSOLUTE_TTL_MS,
  SESSION_REVOKED_REASON,
  USER_STANDING,
} from '@annmitra/shared';
import { Session } from './session.model.js';
import { User } from '../users/user.model.js';
import { recordAudit } from '../audit/audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { AppError } from '../../utils/AppError.js';
import { generateToken, hashToken } from './tokens.js';
import { newFamilyLifetimes, refreshExpiresAt } from './sessionLifetime.js';

const OBJECT_ID = /^[0-9a-f]{24}$/;

/**
 * A new session family (one login, or the new device session after a password change).
 * Runs inside the caller's transaction.
 * @param {{ userId: mongoose.Types.ObjectId, persistent: boolean, userAgent?: string,
 *   ip: string, now?: Date }} input
 * @param {mongoose.ClientSession} dbSession
 * @returns {Promise<{ token: string, session: import('mongoose').Document }>} raw token + doc
 */
export async function createSessionFamily(
  { userId, persistent, userAgent, ip, now = new Date() },
  dbSession,
) {
  const token = generateToken();
  const [session] = await Session.create(
    [
      {
        user: userId,
        familyId: new mongoose.Types.ObjectId(),
        tokenHash: hashToken(token),
        persistent,
        ...newFamilyLifetimes(now),
        lastUsedAt: now,
        userAgent: userAgent ?? '',
        createdIp: ip,
      },
    ],
    { session: dbSession },
  );
  return { token, session };
}

/**
 * Revoke every not-yet-revoked session document of a user (all families).
 * @param {mongoose.Types.ObjectId | string} userId
 * @param {string} reason SESSION_REVOKED_REASON
 * @param {mongoose.ClientSession | undefined} dbSession
 * @param {Date} [now]
 */
export function revokeAllSessions(userId, reason, dbSession, now = new Date()) {
  return Session.updateMany(
    { user: userId, revokedAt: null },
    { $set: { revokedAt: now, revokedReason: reason } },
    { session: dbSession },
  );
}

/**
 * Revoke every not-yet-revoked document of one session family.
 * @param {mongoose.Types.ObjectId | string} familyId
 * @param {string} reason SESSION_REVOKED_REASON
 * @param {mongoose.ClientSession | undefined} dbSession
 * @param {Date} [now]
 */
export function revokeFamily(familyId, reason, dbSession, now = new Date()) {
  return Session.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: now, revokedReason: reason } },
    { session: dbSession },
  );
}

/** The filter for a family's one active document (PHASE-1 §6). */
function activeFamilyFilter(familyId, userId, now) {
  return {
    familyId,
    user: userId,
    rotatedAt: null,
    revokedAt: null,
    // `trusted`: sanitizeFilter (Phase 0) would otherwise neutralise `$gt`.
    absoluteExpiresAt: mongoose.trusted({ $gt: now }),
  };
}

/**
 * The active session document for an access token's `sid`, or null (used by `authenticate`).
 * @param {string} familyId
 * @param {string} userId
 */
export function findActiveSession(familyId, userId) {
  return Session.findOne(activeFamilyFilter(familyId, userId, new Date())).lean();
}

/**
 * Refresh: rotate the presented token inside a transaction (PHASE-1 §5, §5.1; ADR-0003).
 *
 * Order of checks:
 * 1. unknown token → REFRESH_INVALID;
 * 2. a rotated token → reuse: revoke every session of the user, audit, REFRESH_REUSED;
 * 3. a revoked token → REFRESH_INVALID;
 * 4. at or after `absoluteExpiresAt` → AUTH_REAUTH_REQUIRED;
 * 5. after `expiresAt` → SESSION_EXPIRED;
 * 6. a suspended user → revoke this family, ACCOUNT_SUSPENDED (403);
 * 7. otherwise mark the token rotated and issue its replacement in the same family.
 *
 * Two concurrent refreshes with one token conflict in MongoDB; the transaction is retried
 * and the loser then sees a rotated token, i.e. reuse (accepted residual risk, PHASE-1 §4).
 *
 * @param {string} rawToken
 * @param {{ ip: string, userAgent?: string }} context
 * @returns {Promise<{ user: import('mongoose').Document, token: string,
 *   session: import('mongoose').Document }>}
 * @throws {AppError} with `clearCookie: true` for every refusal
 */
export async function rotateRefreshToken(rawToken, { ip, userAgent }) {
  const tokenHash = hashToken(rawToken);
  /** @type {{ error?: AppError, result?: object }} */
  let outcome;

  await mongoose.connection.transaction(async (dbSession) => {
    const now = new Date();
    const fail = (status, code) => {
      outcome = { error: new AppError(status, code) };
    };

    const current = await Session.findOne({ tokenHash }, null, { session: dbSession });
    if (!current) return fail(401, AUTH_ERROR_CODES.REFRESH_INVALID);

    if (current.rotatedAt) {
      await revokeAllSessions(current.user, SESSION_REVOKED_REASON.REUSE_DETECTED, dbSession, now);
      await recordAudit(
        {
          action: AUDIT_ACTIONS.REFRESH_REUSE_DETECTED,
          entity: AUDIT_ENTITIES.SESSION,
          entityId: current.familyId,
          actor: current.user,
          ip,
        },
        { session: dbSession },
      );
      return fail(401, AUTH_ERROR_CODES.REFRESH_REUSED);
    }
    if (current.revokedAt) return fail(401, AUTH_ERROR_CODES.REFRESH_INVALID);
    if (current.absoluteExpiresAt <= now) return fail(401, AUTH_ERROR_CODES.AUTH_REAUTH_REQUIRED);
    if (current.expiresAt <= now) return fail(401, AUTH_ERROR_CODES.SESSION_EXPIRED);

    const user = await User.findById(current.user, null, { session: dbSession });
    if (!user) {
      await revokeFamily(current.familyId, SESSION_REVOKED_REASON.SESSION_REVOKED, dbSession, now);
      return fail(401, AUTH_ERROR_CODES.REFRESH_INVALID);
    }
    if (user.standing === USER_STANDING.SUSPENDED) {
      await revokeFamily(
        current.familyId,
        SESSION_REVOKED_REASON.ACCOUNT_SUSPENDED,
        dbSession,
        now,
      );
      return fail(403, AUTH_ERROR_CODES.ACCOUNT_SUSPENDED);
    }

    const token = generateToken();
    const [next] = await Session.create(
      [
        {
          user: current.user,
          familyId: current.familyId,
          tokenHash: hashToken(token),
          persistent: current.persistent,
          expiresAt: refreshExpiresAt(now, current.absoluteExpiresAt),
          absoluteExpiresAt: current.absoluteExpiresAt,
          lastUsedAt: now,
          userAgent: userAgent ?? '',
          createdIp: ip,
        },
      ],
      { session: dbSession },
    );
    const rotated = await Session.updateOne(
      { _id: current._id, rotatedAt: null, revokedAt: null },
      { $set: { rotatedAt: now, replacedBy: next._id, lastUsedAt: now } },
      { session: dbSession },
    );
    // Inside the transaction's snapshot this cannot change between the read and the write;
    // a concurrent rotation surfaces as a write conflict and the transaction is retried.
    if (rotated.modifiedCount !== 1) throw new Error('Refresh rotation did not apply');

    outcome = { result: { user, token, session: next } };
  });

  if (outcome.error) {
    outcome.error.clearCookie = true;
    throw outcome.error;
  }
  return outcome.result;
}

/**
 * Logout (PHASE-1 §5): revoke the family of the presented token if that token is the
 * family's active one. Idempotent: any other token, or none, changes nothing.
 * @param {string | null} rawToken
 */
export async function logoutByRefreshToken(rawToken) {
  if (!rawToken) return;
  const current = await Session.findOne({ tokenHash: hashToken(rawToken) });
  if (!current || current.rotatedAt || current.revokedAt) return;
  await revokeFamily(current.familyId, SESSION_REVOKED_REASON.LOGOUT, undefined);
}

/**
 * Logout-all: revoke every session of the user and audit it.
 * @param {{ userId: string, ip: string }} input
 */
export async function logoutAll({ userId, ip }) {
  await mongoose.connection.transaction(async (dbSession) => {
    await revokeAllSessions(userId, SESSION_REVOKED_REASON.LOGOUT_ALL, dbSession);
    await recordAudit(
      {
        action: AUDIT_ACTIONS.LOGOUT_ALL,
        entity: AUDIT_ENTITIES.USER,
        entityId: userId,
        actor: userId,
        ip,
      },
      { session: dbSession },
    );
  });
}

/**
 * The caller's active sessions, one entry per family (PHASE-1 §5). Only the caller's own
 * sessions are ever read (ownership).
 * @param {{ userId: string, currentFamilyId: string }} input
 */
export async function listSessions({ userId, currentFamilyId }) {
  const now = new Date();
  const docs = await Session.find({
    user: userId,
    rotatedAt: null,
    revokedAt: null,
    absoluteExpiresAt: mongoose.trusted({ $gt: now }),
    expiresAt: mongoose.trusted({ $gt: now }),
  })
    .sort({ lastUsedAt: -1 })
    .lean();

  return docs.map((doc) => ({
    id: String(doc.familyId),
    userAgent: doc.userAgent,
    // A family starts at login, exactly 30 days before its absolute limit.
    createdAt: new Date(doc.absoluteExpiresAt.getTime() - REFRESH_ABSOLUTE_TTL_MS),
    lastUsedAt: doc.lastUsedAt,
    expiresAt: doc.expiresAt,
    absoluteExpiresAt: doc.absoluteExpiresAt,
    persistent: doc.persistent,
    current: String(doc.familyId) === String(currentFamilyId),
  }));
}

/**
 * Revoke one of the caller's own sessions (by family id). Another user's id, an unknown id,
 * a malformed id and an already-ended session all give the same 404 (PHASE-1 §4).
 * @param {{ userId: string, familyId: string, currentFamilyId: string, ip: string }} input
 * @returns {Promise<{ current: boolean }>}
 * @throws {AppError} 404 SESSION_NOT_FOUND
 */
export async function revokeOwnSession({ userId, familyId, currentFamilyId, ip }) {
  const notFound = () => new AppError(404, AUTH_ERROR_CODES.SESSION_NOT_FOUND);
  if (typeof familyId !== 'string' || !OBJECT_ID.test(familyId)) throw notFound();

  let found = false;
  await mongoose.connection.transaction(async (dbSession) => {
    const now = new Date();
    const active = await Session.findOne(
      {
        ...activeFamilyFilter(familyId, userId, now),
        expiresAt: mongoose.trusted({ $gt: now }),
      },
      { _id: 1 },
      { session: dbSession },
    );
    found = Boolean(active);
    if (!found) return;
    await revokeFamily(familyId, SESSION_REVOKED_REASON.SESSION_REVOKED, dbSession, now);
    await recordAudit(
      {
        action: AUDIT_ACTIONS.SESSION_REVOKED,
        entity: AUDIT_ENTITIES.SESSION,
        entityId: familyId,
        actor: userId,
        ip,
      },
      { session: dbSession },
    );
  });
  if (!found) throw notFound();
  return { current: familyId === String(currentFamilyId) };
}

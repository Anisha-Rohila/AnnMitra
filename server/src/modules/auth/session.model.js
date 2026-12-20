import mongoose from 'mongoose';
import { SESSION_REVOKED_REASON } from '@annmitra/shared';
import { tokenHashField, withoutTokenHash } from './tokenHash.js';

/** Longer user agents are cut, so an unusual browser cannot make login fail. */
export const USER_AGENT_MAX_LENGTH = 512;

/**
 * One document per refresh token, grouped into session families (PHASE-1 §6, ADR-0013 §1).
 *
 * - `familyId` (decision D-b) is an ObjectId generated at login. It is the JWT `sid` and the
 *   `:id` of `DELETE /auth/sessions/:id`.
 * - The active session of a family is its one document with no `rotatedAt` and no
 *   `revokedAt`. That there is only one is enforced by the rotation transaction
 *   (milestone 1.7), not by an index (decision D-d).
 * - Rotated documents are kept so that reuse is detected; TTL on `absoluteExpiresAt` removes
 *   the whole family.
 */
const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    familyId: { type: mongoose.Schema.Types.ObjectId, required: true },
    tokenHash: tokenHashField,
    // "Remember me" (ADR-0013 §9). Carried through every rotation.
    persistent: { type: Boolean, required: true },
    // Sliding: min(issuedAt + 7 days, absoluteExpiresAt).
    expiresAt: { type: Date, required: true },
    // Login time + 30 days, the same for the whole family.
    absoluteExpiresAt: { type: Date, required: true },
    rotatedAt: { type: Date },
    replacedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Session' },
    revokedAt: { type: Date },
    revokedReason: { type: String, enum: Object.values(SESSION_REVOKED_REASON) },
    lastUsedAt: { type: Date, required: true, default: Date.now },
    userAgent: {
      type: String,
      default: '',
      set: (value) => (typeof value === 'string' ? value.slice(0, USER_AGENT_MAX_LENGTH) : value),
    },
    createdIp: { type: String, required: true },
  },
  { timestamps: true, toJSON: { transform: withoutTokenHash } },
);

sessionSchema.pre('validate', function checkLifetimes() {
  if (this.expiresAt && this.absoluteExpiresAt && this.expiresAt > this.absoluteExpiresAt) {
    this.invalidate('expiresAt', 'expiresAt must not be after absoluteExpiresAt', undefined);
  }
  const revoked = this.revokedAt !== undefined && this.revokedAt !== null;
  const hasReason = this.revokedReason !== undefined && this.revokedReason !== null;
  if (revoked !== hasReason) {
    this.invalidate('revokedReason', 'revokedAt and revokedReason are set together', undefined);
  }
});

sessionSchema.index({ tokenHash: 1 }, { unique: true });
sessionSchema.index({ familyId: 1, rotatedAt: 1, revokedAt: 1 });
sessionSchema.index({ user: 1, revokedAt: 1 });
sessionSchema.index({ absoluteExpiresAt: 1 }, { expireAfterSeconds: 0 });

/** @type {mongoose.Model} */
export const Session = mongoose.models.Session ?? mongoose.model('Session', sessionSchema);

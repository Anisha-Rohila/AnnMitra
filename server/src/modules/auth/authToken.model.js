import mongoose from 'mongoose';
import { AUTH_TOKEN_PURPOSE } from '@annmitra/shared';
import { tokenHashField, withoutTokenHash } from './tokenHash.js';

/**
 * Single-use email-verification and password-reset tokens (PHASE-1 §6). They are consumed
 * by an atomic conditional update (milestones 1.5 and 1.8) and removed by TTL.
 */
const authTokenSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: { type: String, required: true, enum: Object.values(AUTH_TOKEN_PURPOSE) },
    tokenHash: tokenHashField,
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date },
  },
  { toJSON: { transform: withoutTokenHash } },
);

authTokenSchema.index({ tokenHash: 1 }, { unique: true });
authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// Issuing or invalidating tokens deletes a user's unconsumed tokens of one purpose.
authTokenSchema.index({ user: 1, purpose: 1 });

/** @type {mongoose.Model} */
export const AuthToken = mongoose.models.AuthToken ?? mongoose.model('AuthToken', authTokenSchema);

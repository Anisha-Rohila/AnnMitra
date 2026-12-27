import mongoose from 'mongoose';
import {
  ALL_DECLINE_REASONS,
  ALL_OFFER_CLOSED_REASONS,
  ALL_OFFER_STATUSES,
  OFFER_LIMITS,
  OFFER_STATUS,
  OFFER_TIER,
} from '@annmitra/shared';

const { Schema } = mongoose;

/*
 * Offer (ADR-0016 §5.1, ARCHITECTURE §8). One per attempt; never deleted, so declines, lapses
 * and closures stay as history (decisions 19, 20 and 24). Phase 5 offers go to verified NGO
 * organisations only (`tier: 'human'`); volunteer offers are Phase 6.
 */
const factorSchema = new Schema(
  {
    D: { type: Number, min: 0, max: 1, required: true },
    C: { type: Number, min: 0, max: 1, required: true },
    U: { type: Number, min: 0, max: 1, required: true },
    R: { type: Number, min: 0, max: 1, required: true },
    N: { type: Number, min: 0, max: 1, required: true },
  },
  { _id: false },
);

const offerSchema = new Schema(
  {
    donation: { type: Schema.Types.ObjectId, ref: 'Donation', required: true, immutable: true },
    tier: { type: String, enum: [OFFER_TIER], default: OFFER_TIER, immutable: true },
    organization: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      immutable: true,
    },
    // The organisation's owner at offer time: the only user who may accept or decline.
    recipientUser: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    allocationRound: { type: Number, min: 1, required: true, immutable: true },
    // 1-based attempt number within the round.
    attempt: { type: Number, min: 1, required: true, immutable: true },
    score: { type: Number, min: 0, max: 1, required: true, immutable: true },
    factors: { type: factorSchema, required: true, immutable: true },
    distanceKm: { type: Number, min: 0, required: true, immutable: true },
    status: { type: String, enum: ALL_OFFER_STATUSES, default: OFFER_STATUS.OPEN, required: true },
    expiresAt: { type: Date, required: true, immutable: true },
    respondedAt: { type: Date },
    closedAt: { type: Date },
    closedReason: { type: String, enum: ALL_OFFER_CLOSED_REASONS },
    declineReason: { type: String, enum: ALL_DECLINE_REASONS },
    declineNote: { type: String, maxlength: OFFER_LIMITS.noteMax },
  },
  { timestamps: true, strict: 'throw' },
);

offerSchema.pre('validate', function checkConsistency() {
  if (this.status === OFFER_STATUS.DECLINED && !this.declineReason) {
    this.invalidate('declineReason', 'REQUIRED');
  }
  if (this.status === OFFER_STATUS.WITHDRAWN && !this.closedReason) {
    this.invalidate('closedReason', 'REQUIRED');
  }
});

// At most one open offer per donation, enforced by the database (ADR-0016 §5.1).
offerSchema.index(
  { donation: 1 },
  {
    unique: true,
    partialFilterExpression: { status: OFFER_STATUS.OPEN },
    name: 'one_open_offer_per_donation',
  },
);
// Timeout sweep.
offerSchema.index({ status: 1, expiresAt: 1 });
// Exclusions and per-round attempts for a donation.
offerSchema.index({ donation: 1, organization: 1, allocationRound: 1 });
// An NGO's inbox, newest first.
offerSchema.index({ recipientUser: 1, createdAt: -1 });
// Capacity today and need over 7 days (accepted servings per organisation).
offerSchema.index({ organization: 1, status: 1, respondedAt: -1 });
// Admin list of quality-concern declines (decision 21).
offerSchema.index(
  { declineReason: 1, respondedAt: -1 },
  { partialFilterExpression: { declineReason: { $type: 'string' } } },
);

export const Offer = mongoose.models.Offer ?? mongoose.model('Offer', offerSchema);

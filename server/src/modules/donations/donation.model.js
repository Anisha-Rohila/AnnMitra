import mongoose from 'mongoose';
import {
  ALLERGENS,
  ALL_DONATION_STATUSES,
  ALL_FOOD_CATEGORIES,
  ALL_RULE_BASES,
  ALL_STORAGE_CONDITIONS,
  DONATION_DIETS,
  DONATION_LIMITS,
  DONATION_STATUS,
  INGREDIENT_FLAGS,
  INGREDIENT_FLAG_VALUES,
  LABEL_STORAGE_CONDITIONS,
  QUANTITY_UNITS,
} from '@annmitra/shared';
import { pointSchema } from '../verification/verification.schema.js';
import { PHOTO_LIMITS, PHOTO_TYPES } from './photoValidation.js';

/*
 * Donation (PHASE-4 §3). No route creates donations until integration patch 2 is approved,
 * and production posting also needs ADR-0015 §8 items 4 and 5. The schema repeats the request
 * limits so a write that skips the shared Zod schema still cannot store out-of-range data.
 */

const { Schema } = mongoose;

const packagedSchema = new Schema(
  {
    useBy: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    bestBefore: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    labelStorage: { type: String, required: true, enum: LABEL_STORAGE_CONDITIONS },
    batchNumber: { type: String, required: true, maxlength: DONATION_LIMITS.batchNumberMax },
    manufacturedOn: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    unopened: { type: Boolean, required: true, enum: [true] },
    storedAsLabelled: { type: Boolean, required: true, enum: [true] },
  },
  { _id: false },
);

const itemSchema = new Schema(
  {
    name: { type: String, required: true, maxlength: DONATION_LIMITS.itemNameMax },
    category: { type: String, required: true, enum: ALL_FOOD_CATEGORIES },
    diet: { type: String, required: true, enum: DONATION_DIETS },
    quantity: {
      value: { type: Number, required: true, min: 0, max: DONATION_LIMITS.quantityMax },
      unit: { type: String, required: true, enum: QUANTITY_UNITS },
    },
    allergens: {
      status: { type: String, required: true, enum: ['declared', 'none'] },
      items: { type: [{ type: String, enum: ALLERGENS }], default: [] },
    },
    ingredientFlags: Object.fromEntries(
      INGREDIENT_FLAGS.map((flag) => [flag, { type: String, enum: INGREDIENT_FLAG_VALUES }]),
    ),
    packaged: { type: packagedSchema },
  },
  { _id: false },
);

const photoSchema = new Schema(
  {
    // Private storage key: never serialised (`donationToJSON`).
    storageKey: { type: String, required: true },
    mimeType: { type: String, required: true, enum: Object.values(PHOTO_TYPES) },
    size: { type: Number, required: true, min: 1, max: PHOTO_LIMITS.maxBytes },
    width: { type: Number, required: true, min: 1 },
    height: { type: Number, required: true, min: 1 },
  },
  { _id: true },
);

const donationSchema = new Schema(
  {
    donor: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    donorOrganization: { type: Schema.Types.ObjectId, ref: 'Organization', immutable: true },
    items: {
      type: [itemSchema],
      validate: (v) => v.length >= 1 && v.length <= DONATION_LIMITS.itemsMax,
    },
    servings: { type: Number, required: true, min: 1, max: DONATION_LIMITS.servingsMax },
    estKg: { type: Number, required: true, min: 0, max: DONATION_LIMITS.estKgMax },
    storage: { type: String, required: true, enum: ALL_STORAGE_CONDITIONS },
    preparedAt: { type: Date },
    safeUntil: { type: Date, required: true },
    pickupWindow: {
      start: { type: Date, required: true },
      end: { type: Date, required: true },
    },
    location: { type: pointSchema, required: true },
    address: { type: Schema.Types.Mixed, required: true },
    notes: { type: String, maxlength: DONATION_LIMITS.notesMax },
    temperatureC: {
      type: Number,
      min: DONATION_LIMITS.temperatureMinC,
      max: DONATION_LIMITS.temperatureMaxC,
    },
    photos: {
      type: [photoSchema],
      validate: (v) => v.length >= 1 && v.length <= PHOTO_LIMITS.maxFiles,
    },
    declaration: {
      version: { type: String, required: true, maxlength: DONATION_LIMITS.declarationVersionMax },
      acceptedAt: { type: Date, required: true },
    },
    safetyCheck: {
      checkedAt: { type: Date, required: true },
      rules: [
        {
          _id: false,
          ruleId: { type: Schema.Types.ObjectId, required: true },
          version: { type: Number, required: true },
          basis: { type: String, required: true, enum: ALL_RULE_BASES },
          maxHours: { type: Number },
        },
      ],
    },
    status: {
      type: String,
      enum: ALL_DONATION_STATUSES,
      default: DONATION_STATUS.LISTED,
      required: true,
    },
    cancelledAt: { type: Date },
    cancelReason: { type: String, maxlength: DONATION_LIMITS.notesMax },
    expiredAt: { type: Date },
    // Phase 5 (ADR-0016). The allocation round starts at 1 and each admin relist adds 1
    // (decision 19); offer attempts are counted per round.
    allocationRound: { type: Number, default: 1, min: 1, required: true },
    acceptedAt: { type: Date },
    acceptedOrganization: { type: Schema.Types.ObjectId, ref: 'Organization' },
    reviewRequiredAt: { type: Date },
    unallocatedAt: { type: Date },
    // Written by each allocation step that opens an offer (a deliberate write conflict).
    lastAllocationAt: { type: Date },
    // Client-supplied `Idempotency-Key` (duplicate-submission protection, PHASE-4 §6).
    idempotencyKey: { type: String, maxlength: 64, immutable: true },
    // SHA-256 of the request (data and photo bytes) that used the key, so a reused key with a
    // different request is refused instead of replayed. Never returned by the API.
    idempotencyFingerprint: { type: String, match: /^[a-f0-9]{64}$/, immutable: true },
  },
  { timestamps: true, strict: 'throw' },
);

donationSchema.pre('validate', function checkConsistency() {
  if (this.pickupWindow?.start && this.pickupWindow?.end) {
    if (this.pickupWindow.start >= this.pickupWindow.end) {
      this.invalidate('pickupWindow', 'PICKUP_WINDOW_INVALID');
    }
    if (this.safeUntil && this.pickupWindow.end > this.safeUntil) {
      this.invalidate('pickupWindow', 'PICKUP_WINDOW_AFTER_SAFE_UNTIL');
    }
  }
  if (this.status === DONATION_STATUS.CANCELLED && !this.cancelledAt) {
    this.invalidate('cancelledAt', 'REQUIRED');
  }
  if (this.status === DONATION_STATUS.EXPIRED && !this.expiredAt) {
    this.invalidate('expiredAt', 'REQUIRED');
  }
  if (
    this.status === DONATION_STATUS.ACCEPTED &&
    (!this.acceptedAt || !this.acceptedOrganization)
  ) {
    this.invalidate('acceptedAt', 'REQUIRED');
  }
});

donationSchema.index({ location: '2dsphere' });
// Expiry sweep and Phase 5 priority.
donationSchema.index({ status: 1, safeUntil: 1 });
// "My donations", newest first.
donationSchema.index({ donor: 1, createdAt: -1 });
// One donation per donor and idempotency key; requests without a key are not constrained.
donationSchema.index(
  { donor: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'one_donation_per_idempotency_key',
  },
);

export const Donation = mongoose.models.Donation ?? mongoose.model('Donation', donationSchema);

import mongoose from 'mongoose';
import {
  ALL_FOOD_CATEGORIES,
  ALL_RULE_BASES,
  ALL_STORAGE_CONDITIONS,
  RULE_BASIS,
  RULE_LIMITS,
} from '@annmitra/shared';

/*
 * FoodSafetyRule (PHASE-4 §3, ADR-0015 D1, D16). Rules are versioned, never edited in place,
 * and created inactive. Only the activate action sets `active`, and it must record who
 * activated the rule, when, and under which owner-approval reference. The schema refuses an
 * active rule without those fields or without a binding citation, so a direct save cannot
 * create one either (defence in depth; PHASE-4-PLAN §7.3).
 *
 * No rule exists in any environment until the owner approves it (ADR-0015 §5.2, §8).
 */

const HTTPS_URL = /^https:\/\/[^\s/@]+(\/\S*)?$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

const citationSchema = new mongoose.Schema(
  {
    source: { type: String, required: true, trim: true, maxlength: RULE_LIMITS.citationTextMax },
    provision: {
      type: String,
      required: true,
      trim: true,
      maxlength: RULE_LIMITS.citationTextMax,
    },
    publishedOn: { type: String, required: true, match: CALENDAR_DATE },
    url: { type: String, required: true, maxlength: RULE_LIMITS.urlMax, match: HTTPS_URL },
    binding: { type: Boolean, required: true },
  },
  { _id: false },
);

const foodSafetyRuleSchema = new mongoose.Schema(
  {
    category: { type: String, required: true, enum: ALL_FOOD_CATEGORIES, immutable: true },
    storage: { type: String, required: true, enum: ALL_STORAGE_CONDITIONS, immutable: true },
    basis: { type: String, required: true, enum: ALL_RULE_BASES },
    maxHours: { type: Number, min: Number.MIN_VALUE, max: RULE_LIMITS.maxHoursMax },
    citations: {
      type: [citationSchema],
      required: true,
      validate: {
        validator: (list) =>
          Array.isArray(list) && list.length >= 1 && list.length <= RULE_LIMITS.citationsMax,
        message: 'CITATIONS_INVALID',
      },
    },
    rationale: { type: String, required: true, trim: true, maxlength: RULE_LIMITS.rationaleMax },
    version: { type: Number, required: true, min: 1, validate: Number.isInteger },
    active: { type: Boolean, required: true, default: false },
    supersedes: { type: mongoose.Schema.Types.ObjectId, ref: 'FoodSafetyRule' },
    approvalReference: {
      type: String,
      trim: true,
      minlength: 1,
      maxlength: RULE_LIMITS.approvalReferenceMax,
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    activatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    activatedAt: { type: Date },
    deactivatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deactivatedAt: { type: Date },
  },
  {
    timestamps: true,
    strict: 'throw',
    toJSON: {
      transform(doc, ret) {
        return {
          id: String(ret._id),
          category: ret.category,
          storage: ret.storage,
          basis: ret.basis,
          maxHours: ret.maxHours ?? null,
          citations: (ret.citations ?? []).map((c) => ({
            source: c.source,
            provision: c.provision,
            publishedOn: c.publishedOn,
            url: c.url,
            binding: c.binding,
          })),
          rationale: ret.rationale,
          version: ret.version,
          active: ret.active,
          supersedes: ret.supersedes ? String(ret.supersedes) : null,
          approvalReference: ret.approvalReference ?? null,
          createdBy: ret.createdBy ? String(ret.createdBy) : null,
          activatedBy: ret.activatedBy ? String(ret.activatedBy) : null,
          activatedAt: ret.activatedAt ?? null,
          deactivatedBy: ret.deactivatedBy ? String(ret.deactivatedBy) : null,
          deactivatedAt: ret.deactivatedAt ?? null,
          createdAt: ret.createdAt,
          updatedAt: ret.updatedAt,
        };
      },
    },
  },
);

foodSafetyRuleSchema.pre('validate', function checkConsistency() {
  const hours = this.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION;
  if (hours && typeof this.maxHours !== 'number') {
    this.invalidate('maxHours', 'MAX_HOURS_INVALID');
  }
  if (!hours && this.maxHours !== null && this.maxHours !== undefined)
    this.invalidate('maxHours', 'MAX_HOURS_INVALID');
  if (this.active === true) {
    if (!this.citations?.some((c) => c.binding === true)) {
      this.invalidate('citations', 'CITATION_BINDING_REQUIRED');
    }
    for (const field of ['approvalReference', 'activatedBy', 'activatedAt']) {
      if (this[field] === null || this[field] === undefined || this[field] === '')
        this.invalidate(field, 'REQUIRED_WHEN_ACTIVE');
    }
  }
});

// Two concurrent new versions of one pair cannot share a number (PHASE-4 §3).
foodSafetyRuleSchema.index({ category: 1, storage: 1, version: 1 }, { unique: true });
// At most one active rule per pair, enforced by the database under concurrency.
foodSafetyRuleSchema.index(
  { category: 1, storage: 1 },
  { unique: true, partialFilterExpression: { active: true }, name: 'one_active_rule_per_pair' },
);

/** @type {mongoose.Model} */
export const FoodSafetyRule =
  mongoose.models.FoodSafetyRule ?? mongoose.model('FoodSafetyRule', foodSafetyRuleSchema);

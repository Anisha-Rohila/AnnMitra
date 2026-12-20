import mongoose from 'mongoose';
import {
  ACCEPTED_TIERS_BY_TYPE,
  ALL_ORGANIZATION_TYPES,
  DIETARY_TYPES,
  FSSAI_NUMBER,
  INDIAN_POSTAL_CODE,
  REGISTRATION_NUMBER,
  TEXT_MAX_LENGTH,
} from '@annmitra/shared';
import {
  fromPoint,
  pointSchema,
  verificationSchema,
  verificationToJSON,
} from '../verification/verification.schema.js';

/**
 * Organization (ARCHITECTURE §8, PHASE-3 §4): an NGO, a partner (animal shelter or compost)
 * or a donor's food business. One per owner. Verification state lives in `verification`.
 */
const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, required: true, maxlength: TEXT_MAX_LENGTH },
    line2: { type: String, maxlength: TEXT_MAX_LENGTH },
    city: { type: String, required: true, maxlength: 100 },
    state: { type: String, required: true, maxlength: 100 },
    postalCode: { type: String, required: true, match: INDIAN_POSTAL_CODE },
  },
  { _id: false },
);

const organizationSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, required: true, enum: ALL_ORGANIZATION_TYPES },
    name: { type: String, required: true, trim: true, maxlength: TEXT_MAX_LENGTH },
    registrationNo: { type: String, match: REGISTRATION_NUMBER },
    fssaiNo: { type: String, match: FSSAI_NUMBER },
    address: { type: addressSchema, required: true },
    location: { type: pointSchema, required: true },
    dailyCapacityServings: { type: Number, min: 1 },
    beneficiaryCount: { type: Number, min: 1 },
    acceptsTiers: { type: [String], default: undefined },
    dietaryAccepts: { type: [{ type: String, enum: DIETARY_TYPES }], default: undefined },
    selfPickupEnabled: { type: Boolean },
    verification: { type: verificationSchema, default: () => ({}) },
  },
  {
    timestamps: true,
    toJSON: {
      // Whitelist: what the owner and admins see. Storage keys are never included.
      transform(doc, ret) {
        return {
          id: String(ret._id),
          owner: String(ret.owner?._id ?? ret.owner),
          type: ret.type,
          name: ret.name,
          registrationNo: ret.registrationNo ?? null,
          fssaiNo: ret.fssaiNo ?? null,
          address: ret.address
            ? {
                line1: ret.address.line1,
                line2: ret.address.line2 ?? null,
                city: ret.address.city,
                state: ret.address.state,
                postalCode: ret.address.postalCode,
              }
            : null,
          location: fromPoint(ret.location),
          dailyCapacityServings: ret.dailyCapacityServings ?? null,
          beneficiaryCount: ret.beneficiaryCount ?? null,
          acceptsTiers: ret.acceptsTiers ?? [],
          dietaryAccepts: ret.dietaryAccepts ?? [],
          selfPickupEnabled: ret.selfPickupEnabled ?? false,
          verification: verificationToJSON(ret.verification),
          createdAt: ret.createdAt,
          updatedAt: ret.updatedAt,
        };
      },
    },
  },
);

organizationSchema.pre('validate', function setTiers() {
  this.acceptsTiers = [...(ACCEPTED_TIERS_BY_TYPE[this.type] ?? [])];
});

// One organisation per owner; also makes concurrent creation race-free.
organizationSchema.index({ owner: 1 }, { unique: true });
organizationSchema.index({ location: '2dsphere' });
organizationSchema.index({ type: 1, 'verification.status': 1 });
organizationSchema.index({ 'verification.status': 1, 'verification.submittedAt': 1 });

/** @type {mongoose.Model} */
export const Organization =
  mongoose.models.Organization ?? mongoose.model('Organization', organizationSchema);

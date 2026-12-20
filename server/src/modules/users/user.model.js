import mongoose from 'mongoose';
import {
  ALL_PARTNER_TYPES,
  ALL_ROLES,
  DEFAULT_LOCALE,
  INDIAN_E164_MOBILE,
  NAME_MAX_LENGTH,
  ROLES,
  SUPPORTED_LOCALES,
  USER_STANDING,
  VEHICLE_CAPACITY_MAX_KG,
  emailSchema,
  normalizeEmail,
} from '@annmitra/shared';
import { pointSchema, verificationSchema } from '../verification/verification.schema.js';

/**
 * User (PHASE-1 §6, PHASE-3 §4). Phase 3 adds the organisation link, an optional location,
 * the volunteer vehicle capacity and the volunteer ID check. Reliability fields come with
 * Phase 6.
 */
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: NAME_MAX_LENGTH },
    email: {
      type: String,
      required: true,
      // Stored normalised (NFKC, trim, lower-case; ADR-0013 §4), so the unique index
      // treats differently typed forms of one address as the same account.
      set: (value) => (typeof value === 'string' ? normalizeEmail(value) : value),
      validate: {
        validator: (value) => emailSchema.safeParse(value).success,
        message: 'email is invalid',
      },
    },
    // E.164 Indian mobile. Not unique and not a login identifier (PHASE-1 D11).
    phone: { type: String, required: true, match: INDIAN_E164_MOBILE },
    // Never selected unless a query asks for it with `.select('+passwordHash')`.
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, required: true, enum: ALL_ROLES },
    partnerType: {
      type: String,
      enum: ALL_PARTNER_TYPES,
      // Allowed only for partners. "Required for partners" is checked in pre('validate'),
      // because Mongoose skips validators for a missing value.
      validate: {
        validator(value) {
          return this.role === ROLES.PARTNER || value === undefined || value === null;
        },
        message: 'partnerType is not allowed for this role',
      },
    },
    language: { type: String, enum: SUPPORTED_LOCALES, default: DEFAULT_LOCALE },
    isEmailVerified: { type: Boolean, default: false },
    standing: {
      type: String,
      enum: Object.values(USER_STANDING),
      default: USER_STANDING.ACTIVE,
    },
    passwordChangedAt: { type: Date },
    // Phase 3. The organisation this user owns (NGO, partner, donor food business).
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization' },
    location: { type: pointSchema, default: undefined },
    vehicleCapacityKg: { type: Number, min: 1, max: VEHICLE_CAPACITY_MAX_KG },
    // Volunteers only: the admin ID check (ARCHITECTURE §2).
    idVerification: { type: verificationSchema, default: undefined },
  },
  {
    timestamps: true,
    toJSON: {
      /**
       * Whitelist (decision D-a): exactly the `user` object of PHASE-1 §5. A field added
       * later is not exposed unless it is added here on purpose. `passwordHash` never is.
       */
      transform(doc, ret) {
        return {
          id: String(ret._id),
          name: ret.name,
          email: ret.email,
          phone: ret.phone,
          role: ret.role,
          partnerType: ret.partnerType ?? null,
          language: ret.language,
          isEmailVerified: ret.isEmailVerified,
          standing: ret.standing,
        };
      },
    },
  },
);

// partnerType is required exactly when the role is partner (REQUIREMENTS §1).
userSchema.pre('validate', function requirePartnerType() {
  if (
    (this.partnerType === undefined || this.partnerType === null) &&
    this.role === ROLES.PARTNER
  ) {
    this.invalidate('partnerType', 'partnerType is required for partners', undefined);
  }
});

// Every volunteer has an ID-check record from creation (PHASE-3 §6).
userSchema.pre('validate', function initialiseIdVerification() {
  if (this.role === ROLES.VOLUNTEER && !this.idVerification) {
    this.idVerification = { status: 'unsubmitted', documents: [] };
  }
});

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ role: 1, standing: 1 });
userSchema.index({ location: '2dsphere' });
userSchema.index(
  { 'idVerification.status': 1, 'idVerification.submittedAt': 1 },
  { partialFilterExpression: { role: ROLES.VOLUNTEER } },
);

/** @type {mongoose.Model} */
export const User = mongoose.models.User ?? mongoose.model('User', userSchema);

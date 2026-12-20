import { ROLES } from '../auth/constants.js';

/*
 * Organisations, verification and documents (PHASE-3 §4, ARCHITECTURE §2 and §8).
 */

/** @readonly */
export const ORGANIZATION_TYPES = Object.freeze({
  NGO: 'ngo',
  ANIMAL_SHELTER: 'animal_shelter',
  COMPOST: 'compost',
  /** A donor that is a food business; needs its FSSAI licence (ARCHITECTURE §2). */
  FOOD_BUSINESS: 'food_business',
});

export const ALL_ORGANIZATION_TYPES = Object.freeze(Object.values(ORGANIZATION_TYPES));

/**
 * Which organisation type a user may own: NGO users an NGO, partners their partner type,
 * donors an optional food business. Volunteers and admins own none.
 * @param {{ role: string, partnerType?: string | null }} user
 * @returns {string | null}
 */
export function organizationTypeForUser({ role, partnerType }) {
  if (role === ROLES.NGO) return ORGANIZATION_TYPES.NGO;
  if (role === ROLES.PARTNER) return partnerType ?? null;
  if (role === ROLES.DONOR) return ORGANIZATION_TYPES.FOOD_BUSINESS;
  return null;
}

/**
 * Verification states (PHASE-3 §6), used for organisations and volunteer ID checks:
 * unsubmitted → pending → verified | rejected; rejected → pending on resubmission;
 * verified → unsubmitted when identity details change; verified → rejected on revocation.
 * @readonly
 */
export const VERIFICATION_STATUS = Object.freeze({
  UNSUBMITTED: 'unsubmitted',
  PENDING: 'pending',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
});

export const ALL_VERIFICATION_STATUSES = Object.freeze(Object.values(VERIFICATION_STATUS));

/** Admin decisions on a pending (or, for `reject`, a verified) subject. */
export const VERIFICATION_DECISIONS = Object.freeze({ VERIFY: 'verify', REJECT: 'reject' });

/** Zero-waste tiers (REQUIREMENTS §2): people, animals, soil. */
export const WASTE_TIERS = Object.freeze({ HUMAN: 'human', ANIMAL: 'animal', COMPOST: 'compost' });

/** The tier an organisation type receives food for; a food business receives none. */
export const ACCEPTED_TIERS_BY_TYPE = Object.freeze({
  [ORGANIZATION_TYPES.NGO]: Object.freeze([WASTE_TIERS.HUMAN]),
  [ORGANIZATION_TYPES.ANIMAL_SHELTER]: Object.freeze([WASTE_TIERS.ANIMAL]),
  [ORGANIZATION_TYPES.COMPOST]: Object.freeze([WASTE_TIERS.COMPOST]),
  [ORGANIZATION_TYPES.FOOD_BUSINESS]: Object.freeze([]),
});

/** Dietary classes an NGO accepts (the FSSAI veg / non-veg marks). */
export const DIETARY_TYPES = Object.freeze(['veg', 'non_veg']);

/** @readonly */
export const DOCUMENT_KINDS = Object.freeze({
  REGISTRATION_CERTIFICATE: 'registration_certificate',
  FSSAI_LICENCE: 'fssai_licence',
  GOVERNMENT_ID: 'government_id',
  OTHER: 'other',
});

/** Kinds an organisation may upload, and the ones it must have before submitting. */
export const ORGANIZATION_DOCUMENT_KINDS = Object.freeze([
  DOCUMENT_KINDS.REGISTRATION_CERTIFICATE,
  DOCUMENT_KINDS.FSSAI_LICENCE,
  DOCUMENT_KINDS.OTHER,
]);

export const REQUIRED_DOCUMENTS_BY_TYPE = Object.freeze({
  [ORGANIZATION_TYPES.NGO]: Object.freeze([DOCUMENT_KINDS.REGISTRATION_CERTIFICATE]),
  [ORGANIZATION_TYPES.ANIMAL_SHELTER]: Object.freeze([DOCUMENT_KINDS.REGISTRATION_CERTIFICATE]),
  [ORGANIZATION_TYPES.COMPOST]: Object.freeze([DOCUMENT_KINDS.REGISTRATION_CERTIFICATE]),
  [ORGANIZATION_TYPES.FOOD_BUSINESS]: Object.freeze([DOCUMENT_KINDS.FSSAI_LICENCE]),
});

/** Kinds a volunteer may upload for the ID check, and the required ones. */
export const VOLUNTEER_DOCUMENT_KINDS = Object.freeze([
  DOCUMENT_KINDS.GOVERNMENT_ID,
  DOCUMENT_KINDS.OTHER,
]);
export const REQUIRED_VOLUNTEER_DOCUMENTS = Object.freeze([DOCUMENT_KINDS.GOVERNMENT_ID]);

/** Accepted upload types, detected from the file's content, not its name. */
export const DOCUMENT_MIME_TYPES = Object.freeze(['application/pdf', 'image/jpeg', 'image/png']);

/** Largest upload (5 MiB) and most documents per organisation or volunteer. */
export const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
export const MAX_DOCUMENTS = 5;

/** FSSAI licence or registration number: 14 digits. */
export const FSSAI_NUMBER = /^\d{14}$/;

/** Registration numbers vary by registrar (society, trust, NGO Darpan …): 3–50 characters. */
export const REGISTRATION_NUMBER = /^[A-Za-z0-9][A-Za-z0-9/.\- ]{1,48}[A-Za-z0-9]$/;

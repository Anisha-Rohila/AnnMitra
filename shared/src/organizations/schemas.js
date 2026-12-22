import { z } from 'zod';
import { VALIDATION_CODES } from '../auth/errorCodes.js';
import { REASON_MAX_LENGTH } from '../profile/constants.js';
import {
  addressSchema,
  errorFor,
  integerSchema,
  locationSchema,
  textSchema,
} from '../profile/schemas.js';
import {
  ALL_ORGANIZATION_TYPES,
  ALL_VERIFICATION_STATUSES,
  DIETARY_TYPES,
  FSSAI_NUMBER,
  ORGANIZATION_DOCUMENT_KINDS,
  ORGANIZATION_TYPES,
  REGISTRATION_NUMBER,
  VERIFICATION_DECISIONS,
  VOLUNTEER_DOCUMENT_KINDS,
} from './constants.js';

/*
 * Organisation profile schemas (PHASE-3 §5). Which fields a type needs is decided by
 * `ORGANIZATION_FIELD_RULES`, used by both the client form and the server.
 */

const registrationNoSchema = z
  .string({ error: errorFor(VALIDATION_CODES.REGISTRATION_NUMBER_INVALID) })
  .trim()
  .regex(REGISTRATION_NUMBER, { error: VALIDATION_CODES.REGISTRATION_NUMBER_INVALID });

const fssaiNoSchema = z
  .string({ error: errorFor(VALIDATION_CODES.FSSAI_NUMBER_INVALID) })
  .trim()
  .regex(FSSAI_NUMBER, { error: VALIDATION_CODES.FSSAI_NUMBER_INVALID });

const dietaryAcceptsSchema = z
  .array(z.enum(DIETARY_TYPES, { error: VALIDATION_CODES.DIET_INVALID }), {
    error: errorFor(VALIDATION_CODES.DIET_INVALID),
  })
  .min(1, { error: VALIDATION_CODES.DIET_INVALID })
  .max(DIETARY_TYPES.length, { error: VALIDATION_CODES.DIET_INVALID })
  .transform((values) => [...new Set(values)]);

/** Every organisation field and its schema (all optional here; rules decide below). */
const fieldSchemas = {
  name: textSchema(),
  registrationNo: registrationNoSchema,
  fssaiNo: fssaiNoSchema,
  address: addressSchema,
  location: locationSchema,
  dailyCapacityServings: integerSchema(1, 100_000),
  beneficiaryCount: integerSchema(1, 1_000_000),
  dietaryAccepts: dietaryAcceptsSchema,
  selfPickupEnabled: z.boolean({ error: VALIDATION_CODES.INVALID_TYPE }),
};

export const ORGANIZATION_FIELDS = Object.freeze(Object.keys(fieldSchemas));

/**
 * Identity fields: what an admin verifies. They are locked while verification is pending,
 * and changing one on a verified organisation returns it to `unsubmitted` (PHASE-3 §6).
 * The other fields are operational and can change at any time.
 */
export const ORGANIZATION_IDENTITY_FIELDS = Object.freeze([
  'name',
  'registrationNo',
  'fssaiNo',
  'address',
  'location',
]);

/**
 * Per type: `required` fields, `optional` fields; any other field is not allowed.
 * NGO verification fields are provisional until the FSSAI text is reviewed (ADR-0011).
 * @readonly
 */
export const ORGANIZATION_FIELD_RULES = Object.freeze({
  [ORGANIZATION_TYPES.NGO]: Object.freeze({
    required: Object.freeze([
      'name',
      'registrationNo',
      'address',
      'location',
      'dailyCapacityServings',
      'beneficiaryCount',
      'dietaryAccepts',
    ]),
    optional: Object.freeze(['fssaiNo', 'selfPickupEnabled']),
  }),
  [ORGANIZATION_TYPES.ANIMAL_SHELTER]: Object.freeze({
    required: Object.freeze(['name', 'registrationNo', 'address', 'location']),
    optional: Object.freeze([]),
  }),
  [ORGANIZATION_TYPES.COMPOST]: Object.freeze({
    required: Object.freeze(['name', 'registrationNo', 'address', 'location']),
    optional: Object.freeze([]),
  }),
  [ORGANIZATION_TYPES.FOOD_BUSINESS]: Object.freeze({
    required: Object.freeze(['name', 'fssaiNo', 'address', 'location']),
    optional: Object.freeze(['registrationNo']),
  }),
});

const baseObject = z.object(
  Object.fromEntries(Object.entries(fieldSchemas).map(([key, schema]) => [key, schema.optional()])),
);

/**
 * @param {string} type
 * @param {{ partial: boolean }} mode `partial` for PATCH: required fields may be omitted but
 *   not cleared; optional fields may be cleared with `null`.
 */
function schemaFor(type, { partial }) {
  const rules = ORGANIZATION_FIELD_RULES[type];
  if (!rules) throw new Error(`Unknown organisation type: ${type}`);
  const allowed = new Set([...rules.required, ...rules.optional]);
  const object = partial
    ? baseObject.extend(
        Object.fromEntries(
          rules.optional.map((key) => [key, fieldSchemas[key].nullable().optional()]),
        ),
      )
    : baseObject;
  return object.superRefine((body, ctx) => {
    for (const [key, value] of Object.entries(body)) {
      if (value !== undefined && !allowed.has(key)) {
        ctx.addIssue({ code: 'custom', path: [key], message: VALIDATION_CODES.FIELD_NOT_ALLOWED });
      }
    }
    if (partial) {
      if (Object.values(body).every((value) => value === undefined)) {
        ctx.addIssue({ code: 'custom', path: [], message: VALIDATION_CODES.EMPTY_UPDATE });
      }
      return;
    }
    for (const key of rules.required) {
      if (body[key] === undefined) {
        ctx.addIssue({ code: 'custom', path: [key], message: VALIDATION_CODES.REQUIRED });
      }
    }
  });
}

/** `POST /organizations/me` for an organisation of `type`. */
export const createOrganizationSchemaFor = (type) => schemaFor(type, { partial: false });

/** `PATCH /organizations/me` for an organisation of `type`. */
export const updateOrganizationSchemaFor = (type) => schemaFor(type, { partial: true });

/** The multipart `kind` field of an organisation document upload. */
export const organizationDocumentKindSchema = z.object({
  kind: z.enum(ORGANIZATION_DOCUMENT_KINDS, {
    error: errorFor(VALIDATION_CODES.DOCUMENT_KIND_INVALID),
  }),
});

/** The multipart `kind` field of a volunteer ID upload. */
export const volunteerDocumentKindSchema = z.object({
  kind: z.enum(VOLUNTEER_DOCUMENT_KINDS, {
    error: errorFor(VALIDATION_CODES.DOCUMENT_KIND_INVALID),
  }),
});

/** Admin decision: `verify`, or `reject` with a reason the owner will read. */
export const verificationDecisionSchema = z
  .object({
    decision: z.enum(Object.values(VERIFICATION_DECISIONS), {
      error: errorFor(VALIDATION_CODES.DECISION_INVALID),
    }),
    reason: z
      .string({ error: VALIDATION_CODES.INVALID_TYPE })
      .trim()
      .max(REASON_MAX_LENGTH, { error: VALIDATION_CODES.TEXT_INVALID })
      .optional()
      .transform((value) => (value === '' ? undefined : value)),
  })
  .superRefine((body, ctx) => {
    if (body.decision === VERIFICATION_DECISIONS.REJECT && body.reason === undefined) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: VALIDATION_CODES.REASON_REQUIRED });
    }
    if (body.decision === VERIFICATION_DECISIONS.VERIFY && body.reason !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: VALIDATION_CODES.FIELD_NOT_ALLOWED,
      });
    }
  });

/** Largest admin list page. */
export const ADMIN_PAGE_SIZE = 20;

const pageSchema = z
  .string({ error: VALIDATION_CODES.PAGE_INVALID })
  .regex(/^[1-9]\d{0,5}$/, { error: VALIDATION_CODES.PAGE_INVALID })
  .transform(Number)
  .default(1);

/** Query of `GET /admin/organizations`. */
export const adminOrganizationListQuerySchema = z.object({
  status: z
    .enum(ALL_VERIFICATION_STATUSES, { error: VALIDATION_CODES.STATUS_INVALID })
    .default('pending'),
  type: z.enum(ALL_ORGANIZATION_TYPES, { error: VALIDATION_CODES.INVALID_TYPE }).optional(),
  page: pageSchema,
});

/** Query of `GET /admin/volunteers`. */
export const adminVolunteerListQuerySchema = z.object({
  status: z
    .enum(ALL_VERIFICATION_STATUSES, { error: VALIDATION_CODES.STATUS_INVALID })
    .default('pending'),
  page: pageSchema,
});

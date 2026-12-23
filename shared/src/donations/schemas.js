import { z } from 'zod';
import { VALIDATION_CODES } from '../auth/errorCodes.js';
import { TEXT_MAX_LENGTH } from '../profile/constants.js';
import {
  addressSchema,
  errorFor,
  integerSchema,
  locationSchema,
  textSchema,
} from '../profile/schemas.js';
import {
  ALL_FOOD_CATEGORIES,
  ALL_RULE_BASES,
  ALL_STORAGE_CONDITIONS,
  ALLERGEN_STATUS,
  ALLERGENS,
  DONATION_DIETS,
  DONATION_LIMITS,
  DONATION_VALIDATION_CODES as CODES,
  FOOD_CATEGORIES,
  INGREDIENT_FLAG_VALUES,
  INGREDIENT_FLAGS,
  LABEL_STORAGE_CONDITIONS,
  QUANTITY_UNITS,
  RULE_BASIS,
  RULE_LIMITS,
} from './constants.js';
import { parseCalendarDate } from './dates.js';

/*
 * Request schemas for donations and food-safety rules (PHASE-4 §3, §6). Shape only: whether a
 * listing is within an active rule is decided by `checkDonationSafety`, and whether a
 * declaration version is approved by `isCurrentDeclarationVersion`. Unknown keys are stripped,
 * so a client can never set `status`, `donor`, `safetyCheck`, `active`, `version` or
 * `declaration.acceptedAt`.
 */

/** A real calendar date `YYYY-MM-DD`. @param {string} [missingCode] */
const calendarDateSchema = (missingCode = VALIDATION_CODES.REQUIRED) =>
  z
    .string({ error: (issue) => (issue.input === undefined ? missingCode : CODES.DATE_INVALID) })
    .refine((value) => parseCalendarDate(value) !== null, { error: CODES.DATE_INVALID });

/** An ISO 8601 instant with `Z` or an offset, parsed to a Date. */
const instantSchema = z
  .string({ error: errorFor(CODES.DATE_INVALID) })
  .max(40, { error: CODES.DATE_INVALID })
  .pipe(z.iso.datetime({ offset: true, error: CODES.DATE_INVALID }))
  .transform((value) => new Date(value));

const optionalText = (max) =>
  z
    .string({ error: VALIDATION_CODES.INVALID_TYPE })
    .trim()
    .max(max, { error: VALIDATION_CODES.TEXT_INVALID })
    .optional()
    .transform((value) => (value === '' ? undefined : value));

const enumOf = (values, code) => z.enum(values, { error: errorFor(code) });

/** Packaged-item label data (ADR-0015 D10). Best Before is recorded only. */
export const packagedDetailsSchema = z.object(
  {
    useBy: calendarDateSchema(CODES.USE_BY_DATE_REQUIRED),
    bestBefore: calendarDateSchema().optional(),
    labelStorage: enumOf(LABEL_STORAGE_CONDITIONS, CODES.STORAGE_INVALID),
    batchNumber: textSchema(DONATION_LIMITS.batchNumberMax),
    manufacturedOn: calendarDateSchema().optional(),
    unopened: z.literal(true, { error: CODES.PACKAGE_CONFIRMATION_REQUIRED }),
    storedAsLabelled: z.literal(true, { error: CODES.PACKAGE_CONFIRMATION_REQUIRED }),
  },
  { error: errorFor(VALIDATION_CODES.INVALID_TYPE) },
);

const allergensSchema = z
  .object(
    {
      status: enumOf(Object.values(ALLERGEN_STATUS), CODES.ALLERGENS_REQUIRED),
      items: z
        .array(enumOf(ALLERGENS, CODES.ALLERGEN_INVALID), { error: CODES.ALLERGEN_INVALID })
        .max(ALLERGENS.length, { error: CODES.ALLERGEN_INVALID })
        .default([])
        .transform((values) => [...new Set(values)]),
    },
    { error: errorFor(CODES.ALLERGENS_REQUIRED) },
  )
  .superRefine((value, ctx) => {
    if (value.status === ALLERGEN_STATUS.UNKNOWN) {
      ctx.addIssue({ code: 'custom', path: ['status'], message: CODES.ALLERGENS_REQUIRED });
    } else if ((value.status === ALLERGEN_STATUS.DECLARED) !== value.items.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['items'], message: CODES.ALLERGEN_INVALID });
    }
  });

const ingredientFlagsSchema = z
  .partialRecord(
    z.enum(INGREDIENT_FLAGS, { error: CODES.INGREDIENT_FLAG_INVALID }),
    z.enum(INGREDIENT_FLAG_VALUES, { error: CODES.INGREDIENT_FLAG_INVALID }),
    { error: CODES.INGREDIENT_FLAG_INVALID },
  )
  .optional()
  .transform((flags) =>
    Object.fromEntries(INGREDIENT_FLAGS.map((flag) => [flag, flags?.[flag] ?? 'unknown'])),
  );

export const donationItemSchema = z
  .object(
    {
      name: textSchema(DONATION_LIMITS.itemNameMax),
      category: enumOf(ALL_FOOD_CATEGORIES, CODES.CATEGORY_INVALID),
      diet: enumOf(DONATION_DIETS, VALIDATION_CODES.DIET_INVALID),
      quantity: z.object(
        {
          value: z
            .number({ error: errorFor(VALIDATION_CODES.NUMBER_INVALID) })
            .positive({ error: VALIDATION_CODES.NUMBER_INVALID })
            .max(DONATION_LIMITS.quantityMax, { error: VALIDATION_CODES.NUMBER_INVALID }),
          unit: enumOf(QUANTITY_UNITS, CODES.UNIT_INVALID),
        },
        { error: errorFor(VALIDATION_CODES.INVALID_TYPE) },
      ),
      allergens: allergensSchema,
      ingredientFlags: ingredientFlagsSchema,
      packaged: packagedDetailsSchema.optional(),
    },
    { error: errorFor(VALIDATION_CODES.INVALID_TYPE) },
  )
  .superRefine((item, ctx) => {
    const isPackaged = item.category === FOOD_CATEGORIES.PACKAGED_SEALED;
    if (isPackaged && item.packaged === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['packaged'],
        message: CODES.PACKAGED_DETAILS_REQUIRED,
      });
    } else if (!isPackaged && item.packaged !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['packaged'],
        message: CODES.PACKAGED_DETAILS_NOT_ALLOWED,
      });
    }
  });

/**
 * The JSON `data` part of `POST /donations` (PHASE-4 §6). The declaration is a ticked box plus
 * the version shown; the server sets `acceptedAt` and checks the version.
 */
export const createDonationSchema = z
  .object({
    items: z
      .array(donationItemSchema, { error: errorFor(CODES.ITEMS_INVALID) })
      .min(1, { error: CODES.ITEMS_INVALID })
      .max(DONATION_LIMITS.itemsMax, { error: CODES.ITEMS_INVALID }),
    servings: integerSchema(1, DONATION_LIMITS.servingsMax),
    estKg: z
      .number({ error: errorFor(VALIDATION_CODES.NUMBER_INVALID) })
      .positive({ error: VALIDATION_CODES.NUMBER_INVALID })
      .max(DONATION_LIMITS.estKgMax, { error: VALIDATION_CODES.NUMBER_INVALID }),
    storage: enumOf(ALL_STORAGE_CONDITIONS, CODES.STORAGE_INVALID),
    preparedAt: instantSchema.optional(),
    safeUntil: instantSchema,
    pickupWindow: z.object(
      { start: instantSchema, end: instantSchema },
      { error: errorFor(CODES.PICKUP_WINDOW_INVALID) },
    ),
    location: locationSchema,
    address: addressSchema.extend({ landmark: optionalText(TEXT_MAX_LENGTH) }),
    notes: optionalText(DONATION_LIMITS.notesMax),
    temperatureC: z
      .number({ error: VALIDATION_CODES.NUMBER_INVALID })
      .min(DONATION_LIMITS.temperatureMinC, { error: VALIDATION_CODES.NUMBER_INVALID })
      .max(DONATION_LIMITS.temperatureMaxC, { error: VALIDATION_CODES.NUMBER_INVALID })
      .optional(),
    declaration: z.object(
      {
        version: z
          .string({ error: CODES.DECLARATION_VERSION_INVALID })
          .min(1, { error: CODES.DECLARATION_VERSION_INVALID })
          .max(DONATION_LIMITS.declarationVersionMax, {
            error: CODES.DECLARATION_VERSION_INVALID,
          }),
        accepted: z.literal(true, { error: CODES.DECLARATION_REQUIRED }),
      },
      { error: CODES.DECLARATION_REQUIRED },
    ),
  })
  .superRefine((body, ctx) => {
    const needsPreparedAt = body.items.some(
      (item) => item.category !== FOOD_CATEGORIES.PACKAGED_SEALED,
    );
    if (needsPreparedAt && body.preparedAt === undefined) {
      ctx.addIssue({ code: 'custom', path: ['preparedAt'], message: CODES.PREPARED_AT_REQUIRED });
    }
  });

const citationSchema = z.object(
  {
    source: textSchema(RULE_LIMITS.citationTextMax),
    provision: textSchema(RULE_LIMITS.citationTextMax),
    publishedOn: calendarDateSchema(),
    url: z
      .string({ error: errorFor(CODES.URL_INVALID) })
      .trim()
      .max(RULE_LIMITS.urlMax, { error: CODES.URL_INVALID })
      .refine(isPlainHttpsUrl, { error: CODES.URL_INVALID }),
    binding: z.boolean({ error: errorFor(VALIDATION_CODES.INVALID_TYPE) }),
  },
  { error: errorFor(CODES.CITATIONS_INVALID) },
);

/** @param {string} value */
function isPlainHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '' && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Rule fields an admin may set on create and on a new version (never `active`, `version`). */
const ruleFieldsShape = {
  basis: enumOf(ALL_RULE_BASES, CODES.BASIS_INVALID),
  maxHours: z
    .number({ error: CODES.MAX_HOURS_INVALID })
    .positive({ error: CODES.MAX_HOURS_INVALID })
    .max(RULE_LIMITS.maxHoursMax, { error: CODES.MAX_HOURS_INVALID })
    .optional(),
  citations: z
    .array(citationSchema, { error: errorFor(CODES.CITATIONS_INVALID) })
    .min(1, { error: CODES.CITATIONS_INVALID })
    .max(RULE_LIMITS.citationsMax, { error: CODES.CITATIONS_INVALID }),
  rationale: textSchema(RULE_LIMITS.rationaleMax),
};

/** `maxHours` is required for, and only for, the hours basis. */
function checkMaxHours(rule, ctx) {
  const needsHours = rule.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION;
  if (needsHours !== (rule.maxHours !== undefined)) {
    ctx.addIssue({ code: 'custom', path: ['maxHours'], message: CODES.MAX_HOURS_INVALID });
  }
}

/**
 * `POST /admin/food-safety-rules`: the rule is created inactive (ADR-0015 D16). Strict: a
 * client-sent `active`, `version`, `approvalReference` or activation field is refused, not
 * silently dropped.
 */
export const createFoodSafetyRuleSchema = z
  .strictObject(
    {
      category: enumOf(ALL_FOOD_CATEGORIES, CODES.CATEGORY_INVALID),
      storage: enumOf(ALL_STORAGE_CONDITIONS, CODES.STORAGE_INVALID),
      ...ruleFieldsShape,
    },
    { error: errorFor(VALIDATION_CODES.INVALID_TYPE) },
  )
  .superRefine(checkMaxHours);

/**
 * `POST /admin/food-safety-rules/:id/versions`: category and storage come from the rule, so
 * sending them is refused (strict).
 */
export const createFoodSafetyRuleVersionSchema = z
  .strictObject(ruleFieldsShape, { error: errorFor(VALIDATION_CODES.INVALID_TYPE) })
  .superRefine(checkMaxHours);
/** `POST /admin/food-safety-rules/:id/activate` (ADR-0015 D16, approved 2026-12-21). */
export const activateFoodSafetyRuleSchema = z.strictObject(
  {
    approvalReference: z
      .string({ error: CODES.APPROVAL_REFERENCE_REQUIRED })
      .trim()
      .min(1, { error: CODES.APPROVAL_REFERENCE_REQUIRED })
      .max(RULE_LIMITS.approvalReferenceMax, { error: VALIDATION_CODES.TEXT_INVALID }),
  },
  {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? VALIDATION_CODES.INVALID_TYPE
        : CODES.APPROVAL_REFERENCE_REQUIRED,
  },
);

/**
 * `POST /donations/:id/cancel` body: an optional reason, trimmed, at most `notesMax`
 * characters. Any other key is refused.
 */
export const cancelDonationSchema = z.strictObject(
  { reason: optionalText(DONATION_LIMITS.notesMax) },
  { error: () => VALIDATION_CODES.INVALID_TYPE },
);

/**
 * `POST /admin/food-safety-rules/:id/deactivate` body: none (PHASE-4 §6). An empty object is
 * accepted; any key is refused rather than silently ignored.
 */
export const deactivateFoodSafetyRuleSchema = z.strictObject(
  {},
  { error: () => VALIDATION_CODES.INVALID_TYPE },
);

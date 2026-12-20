import { z } from 'zod';
import { VALIDATION_CODES } from '../auth/errorCodes.js';
import { phoneSchema } from '../auth/phone.js';
import { NAME_MAX_LENGTH } from '../auth/schemas.js';
import { SUPPORTED_LOCALES } from '../locales.js';
import {
  INDIA_BOUNDS,
  INDIAN_POSTAL_CODE,
  TEXT_MAX_LENGTH,
  VEHICLE_CAPACITY_MAX_KG,
} from './constants.js';

/** @param {string} invalidCode code to use when the value is present but wrong */
export const errorFor = (invalidCode) => (issue) =>
  issue.input === undefined ? VALIDATION_CODES.REQUIRED : invalidCode;

/**
 * Trimmed text, 1 to `max` characters.
 * @param {number} [max]
 * @param {string} [invalidCode]
 */
export const textSchema = (max = TEXT_MAX_LENGTH, invalidCode = VALIDATION_CODES.TEXT_INVALID) =>
  z
    .string({ error: errorFor(VALIDATION_CODES.INVALID_TYPE) })
    .trim()
    .min(1, { error: VALIDATION_CODES.REQUIRED })
    .max(max, { error: invalidCode });

/**
 * A whole number between `min` and `max`.
 * @param {number} min
 * @param {number} max
 */
export const integerSchema = (min, max) =>
  z
    .number({ error: errorFor(VALIDATION_CODES.NUMBER_INVALID) })
    .int({ error: VALIDATION_CODES.NUMBER_INVALID })
    .min(min, { error: VALIDATION_CODES.NUMBER_INVALID })
    .max(max, { error: VALIDATION_CODES.NUMBER_INVALID });

const nameSchema = textSchema(NAME_MAX_LENGTH, VALIDATION_CODES.NAME_INVALID);

/**
 * A point inside India as `{ lat, lng }` (the API shape). The server stores GeoJSON
 * `[lng, lat]` (ARCHITECTURE §8).
 */
export const locationSchema = z.object(
  {
    lat: z
      .number({ error: errorFor(VALIDATION_CODES.LOCATION_INVALID) })
      .min(INDIA_BOUNDS.minLat, { error: VALIDATION_CODES.LOCATION_INVALID })
      .max(INDIA_BOUNDS.maxLat, { error: VALIDATION_CODES.LOCATION_INVALID }),
    lng: z
      .number({ error: errorFor(VALIDATION_CODES.LOCATION_INVALID) })
      .min(INDIA_BOUNDS.minLng, { error: VALIDATION_CODES.LOCATION_INVALID })
      .max(INDIA_BOUNDS.maxLng, { error: VALIDATION_CODES.LOCATION_INVALID }),
  },
  { error: errorFor(VALIDATION_CODES.LOCATION_INVALID) },
);

/** A postal address in India. */
export const addressSchema = z.object(
  {
    line1: textSchema(),
    line2: z
      .string({ error: VALIDATION_CODES.INVALID_TYPE })
      .trim()
      .max(TEXT_MAX_LENGTH, { error: VALIDATION_CODES.TEXT_INVALID })
      .optional()
      .transform((value) => (value === '' ? undefined : value)),
    city: textSchema(100),
    state: textSchema(100),
    postalCode: z
      .string({ error: errorFor(VALIDATION_CODES.POSTAL_CODE_INVALID) })
      .trim()
      .regex(INDIAN_POSTAL_CODE, { error: VALIDATION_CODES.POSTAL_CODE_INVALID }),
  },
  { error: errorFor(VALIDATION_CODES.INVALID_TYPE) },
);

/**
 * `PATCH /users/me` (PHASE-3 §5). Every field is optional, but at least one must be given.
 * `location: null` clears the stored location. `vehicleCapacityKg` is accepted only from
 * volunteers; the server checks the role.
 */
export const updateProfileSchema = z
  .object({
    name: nameSchema.optional(),
    phone: phoneSchema.optional(),
    language: z.enum(SUPPORTED_LOCALES, { error: VALIDATION_CODES.LANGUAGE_INVALID }).optional(),
    location: locationSchema.nullable().optional(),
    vehicleCapacityKg: integerSchema(1, VEHICLE_CAPACITY_MAX_KG).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    path: [],
    error: VALIDATION_CODES.EMPTY_UPDATE,
  });

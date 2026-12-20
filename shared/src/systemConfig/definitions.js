import { z } from 'zod';
import { VALIDATION_CODES } from '../auth/errorCodes.js';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '../locales.js';
import { locationSchema } from '../profile/schemas.js';

/*
 * Admin-configurable settings (ARCHITECTURE §10). Each key has its default, a value schema
 * and display metadata:
 * - `provisional`: a starting value that is not a validated operational value; the admin
 *   screen labels it as provisional (ARCHITECTURE §10).
 * - `readOnly`: derived by the system, never set by an admin.
 * - `usedFromPhase`: the roadmap phase whose feature reads it (ARCHITECTURE §13). Settings
 *   read by a later phase are stored now and say so on screen (PHASE-3 §6).
 * - `public`: returned by `GET /config/public` without signing in.
 */

const invalid = VALIDATION_CODES.CONFIG_VALUE_INVALID;
const number = (min, max) =>
  z.number({ error: invalid }).min(min, { error: invalid }).max(max, { error: invalid });
const integer = (min, max) => number(min, max).int({ error: invalid });

const weightsSchema = z
  .object(
    { D: number(0, 1), C: number(0, 1), U: number(0, 1), R: number(0, 1), N: number(0, 1) },
    { error: invalid },
  )
  .strict()
  .refine((weights) => Math.abs(Object.values(weights).reduce((a, b) => a + b, 0) - 1) < 1e-9, {
    error: invalid,
  });

const deltasSchema = z
  .object(
    {
      onTime: integer(-100, 100),
      late: integer(-100, 100),
      noShow: integer(-100, 100),
      timelyDecline: integer(-100, 100),
      offerTimeout: integer(-100, 100),
    },
    { error: invalid },
  )
  .strict();

const publishedLocalesSchema = z
  .array(z.enum(SUPPORTED_LOCALES, { error: invalid }), { error: invalid })
  .refine((locales) => locales.includes(DEFAULT_LOCALE), { error: invalid })
  .transform((locales) => SUPPORTED_LOCALES.filter((locale) => locales.includes(locale)));

/** @typedef {{ default: unknown, schema: import('zod').ZodType, provisional: boolean,
 *   readOnly: boolean, usedFromPhase: number, public: boolean }} SystemConfigDefinition */

const define = (value, schema, options = {}) =>
  Object.freeze({
    default: value,
    schema,
    provisional: false,
    readOnly: false,
    public: false,
    usedFromPhase: 3,
    ...options,
  });

/** @type {Readonly<Record<string, SystemConfigDefinition>>} */
export const SYSTEM_CONFIG_DEFINITIONS = Object.freeze({
  'allocation.weights': define({ D: 0.3, C: 0.25, U: 0.2, R: 0.15, N: 0.1 }, weightsSchema, {
    usedFromPhase: 5,
  }),
  'allocation.initialRadiusKm': define(10, number(1, 100), { usedFromPhase: 5 }),
  'allocation.radiusExpansion': define(false, z.boolean({ error: invalid }), { usedFromPhase: 5 }),
  'offers.timeoutMinutes': define(5, integer(1, 60), { usedFromPhase: 5 }),
  'offers.maxAttemptsPerTier': define(3, integer(1, 10), { usedFromPhase: 5 }),
  'volunteerOffers.timeoutMinutes': define(5, integer(1, 60), {
    usedFromPhase: 6,
    provisional: true,
  }),
  'volunteerOffers.maxAttempts': define(3, integer(1, 10), { usedFromPhase: 6, provisional: true }),
  'feasibility.avgSpeedKmh': define(20, number(1, 120), { usedFromPhase: 5, provisional: true }),
  'feasibility.handlingBufferMinutes': define(15, integer(0, 240), {
    usedFromPhase: 5,
    provisional: true,
  }),
  'pickup.noShowGraceMinutes': define(15, integer(0, 240), { usedFromPhase: 6, provisional: true }),
  'reliability.initial': define(70, integer(0, 100), { usedFromPhase: 6 }),
  'reliability.deltas': define(
    { onTime: 2, late: -3, noShow: -8, timelyDecline: 0, offerTimeout: 0 },
    deltasSchema,
    { usedFromPhase: 6 },
  ),
  'reliability.pauseThreshold': define(60, integer(0, 100), { usedFromPhase: 6 }),
  'reliability.pauseDays': define(3, integer(1, 90), { usedFromPhase: 6 }),
  // Derived: true only with at least one active, vet-approved AnimalFoodRule (ADR-0007),
  // which cannot exist before Phase 7. Never settable.
  'animalTier.enabled': define(false, z.literal(false, { error: invalid }), {
    usedFromPhase: 7,
    readOnly: true,
  }),
  'i18n.publishedLocales': define([DEFAULT_LOCALE], publishedLocalesSchema, { public: true }),
  'pilot.name': define(
    'CEC Landran',
    z.string({ error: invalid }).trim().min(1, { error: invalid }).max(100, { error: invalid }),
    { public: true },
  ),
  // "To be geocoded" and "to confirm" (ARCHITECTURE §10): unset until an admin enters them.
  'pilot.center': define(null, locationSchema.nullable(), { public: true }),
  'pilot.serviceRadiusKm': define(null, number(1, 200).nullable(), { public: true }),
});

export const SYSTEM_CONFIG_KEYS = Object.freeze(Object.keys(SYSTEM_CONFIG_DEFINITIONS));

/** `PUT /admin/config/:key` body; the value is checked against the key's own schema. */
export const updateSystemConfigSchema = z
  .object({ value: z.unknown() })
  .refine((body) => body.value !== undefined, {
    path: ['value'],
    error: VALIDATION_CODES.REQUIRED,
  });

import mongoose from 'mongoose';
import {
  AUTH_ERROR_CODES,
  DONATION_VALIDATION_CODES,
  OFFER_VALIDATION_CODES,
  VALIDATION_CODES,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';

/*
 * Request parsing for Phase 4 services. The Phase 1–3 `validate` middleware maps any code it
 * does not know to `INVALID_TYPE`, and changing it is a Phase 0–3 change (PHASE-4-PLAN, batch 1
 * status). Phase 4 parses here instead, passing through only the codes the shared schemas define.
 */

const KNOWN_CODES = new Set([
  ...Object.values(VALIDATION_CODES),
  ...Object.values(DONATION_VALIDATION_CODES),
  ...Object.values(OFFER_VALIDATION_CODES),
]);

/**
 * Codes that PHASE-4 §6 returns as the top-level error code when they are the only problem.
 */
const TOP_LEVEL_CODES = new Set([DONATION_VALIDATION_CODES.APPROVAL_REFERENCE_REQUIRED]);

/**
 * Parse `input` with a Zod schema, or throw 400 `VALIDATION_ERROR` with `{ path, code }`
 * details. Unknown keys are refused by the strict shared schemas.
 * @template T
 * @param {import('zod').ZodType<T>} schema
 * @param {unknown} input
 * @returns {T}
 */
export function parseOrThrow(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => ({
    path: issue.path.join('.'),
    code: KNOWN_CODES.has(issue.message) ? issue.message : VALIDATION_CODES.INVALID_TYPE,
  }));
  const codes = new Set(details.map((d) => d.code));
  if (codes.size === 1) {
    const [only] = codes;
    if (TOP_LEVEL_CODES.has(only)) throw new AppError(400, only);
  }
  throw new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, { details });
}

/**
 * A path id as an ObjectId, or null. Only the 24-hex-character form is accepted: Mongoose also
 * treats any 12-character string as a valid id, which would turn arbitrary text into a lookup.
 * @param {unknown} id
 */
export function toObjectId(id) {
  if (id instanceof mongoose.Types.ObjectId) return id;
  return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)
    ? new mongoose.Types.ObjectId(id)
    : null;
}

import { z } from 'zod';
import { VALIDATION_CODES } from './errorCodes.js';

/** Indian mobile number in E.164 form: +91, then 10 digits starting 6–9. */
export const INDIAN_E164_MOBILE = /^\+91[6-9]\d{9}$/;

/**
 * Remove the spaces and hyphens people type for readability ("+91 98765-43210").
 * Nothing else is changed: the country code must be present.
 * @param {string} phone
 */
export function normalizePhone(phone) {
  return phone.replace(/[\s-]/g, '');
}

/** A phone number, normalised to E.164 and validated (PHASE-1 D11). Not unique; not a login id. */
export const phoneSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined ? VALIDATION_CODES.REQUIRED : VALIDATION_CODES.INVALID_TYPE,
  })
  .transform(normalizePhone)
  .pipe(z.string().regex(INDIAN_E164_MOBILE, { error: VALIDATION_CODES.PHONE_INVALID }));

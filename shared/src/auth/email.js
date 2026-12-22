import { z } from 'zod';
import { VALIDATION_CODES } from './errorCodes.js';

/** RFC 5321 limit for a forward path. */
export const EMAIL_MAX_LENGTH = 254;

/**
 * Normalise an email address for storage, lookup and rate-limit keys (ADR-0013 §4):
 * Unicode NFKC, trim, lower-case. Dots and `+tags` are kept, because they are distinct
 * addresses for account identity.
 * @param {string} email
 */
export function normalizeEmail(email) {
  return email.normalize('NFKC').trim().toLowerCase();
}

/** An email address, normalised and then validated. Output is the normalised form. */
export const emailSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined ? VALIDATION_CODES.REQUIRED : VALIDATION_CODES.INVALID_TYPE,
  })
  .transform(normalizeEmail)
  .pipe(
    z
      .email({ error: VALIDATION_CODES.EMAIL_INVALID })
      .max(EMAIL_MAX_LENGTH, { error: VALIDATION_CODES.EMAIL_INVALID }),
  );

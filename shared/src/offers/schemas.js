import { z } from 'zod';
import { VALIDATION_CODES } from '../auth/errorCodes.js';
import {
  ALL_DECLINE_REASONS,
  DECLINE_NOTE_REQUIRED_REASONS,
  OFFER_LIMITS,
  OFFER_VALIDATION_CODES,
} from './constants.js';

const note = z
  .string({ error: VALIDATION_CODES.INVALID_TYPE })
  .trim()
  .max(OFFER_LIMITS.noteMax, { error: VALIDATION_CODES.TEXT_INVALID })
  .optional()
  .transform((value) => (value === '' ? undefined : value));

/**
 * `POST /offers/:id/decline` (decision 21): a reason from the taxonomy; a note (≤ 500, trimmed)
 * required for `other` and `quality_concern`, optional otherwise.
 */
export const declineOfferSchema = z
  .strictObject(
    {
      reason: z.enum(ALL_DECLINE_REASONS, { error: OFFER_VALIDATION_CODES.DECLINE_REASON_INVALID }),
      note,
    },
    { error: () => VALIDATION_CODES.INVALID_TYPE },
  )
  .superRefine((value, ctx) => {
    if (DECLINE_NOTE_REQUIRED_REASONS.includes(value.reason) && !value.note) {
      ctx.addIssue({
        code: 'custom',
        path: ['note'],
        message: OFFER_VALIDATION_CODES.DECLINE_NOTE_REQUIRED,
      });
    }
  });

/** `POST /offers/:id/accept`: no body fields. */
export const acceptOfferSchema = z.strictObject({}, { error: () => VALIDATION_CODES.INVALID_TYPE });

/** `POST /admin/donations/:id/relist`: an optional admin note (≤ 500, specified by accepted ADR-0016 §8). */
export const relistDonationSchema = z.strictObject(
  { note },
  { error: () => VALIDATION_CODES.INVALID_TYPE },
);

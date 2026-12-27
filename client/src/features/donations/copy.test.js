import { describe, expect, it } from 'vitest';
import { DONATION_VALIDATION_CODES, RULE_LIMITS } from '@annmitra/shared';
import { LABELS, messageFor, requestMessageFor } from './copy.js';

describe('Phase 4 messages', () => {
  it('gives every code the donation and rule APIs return a specific message', () => {
    for (const code of [
      'IMAGE_INVALID',
      'OUTSIDE_SERVICE_AREA',
      'STORAGE_UNAVAILABLE',
      'UPLOAD_TIMEOUT',
      'ORGANIZATION_NOT_VERIFIED',
      DONATION_VALIDATION_CODES.MAX_HOURS_INVALID,
      DONATION_VALIDATION_CODES.CITATIONS_INVALID,
      DONATION_VALIDATION_CODES.DATA_TOO_LARGE,
      'DONATION_STATE_CONFLICT',
      'RULE_STATE_CONFLICT',
      'IDEMPOTENCY_KEY_REUSED',
    ]) {
      expect(messageFor(code), code).not.toBe('Check this field.');
    }
  });

  it('states the shared limits, so the wording cannot drift from validation', () => {
    expect(messageFor(DONATION_VALIDATION_CODES.MAX_HOURS_INVALID)).toContain(
      String(RULE_LIMITS.maxHoursMax),
    );
    expect(messageFor(DONATION_VALIDATION_CODES.CITATIONS_INVALID)).toContain(
      String(RULE_LIMITS.citationsMax),
    );
  });

  it('never uses the field fallback for a whole request', () => {
    expect(requestMessageFor('NETWORK_ERROR')).toBe(LABELS.requestFailed);
    expect(requestMessageFor(undefined)).toBe(LABELS.requestFailed);
    expect(requestMessageFor('DONATION_STATE_CONFLICT')).toMatch(/can no longer be cancelled/);
    expect(requestMessageFor('UPLOAD_TIMEOUT')).toMatch(/took too long to upload/);
    expect(messageFor(undefined)).toBeUndefined();
    expect(messageFor('SOMETHING_NEW')).toBe('Check this field.');
  });
});

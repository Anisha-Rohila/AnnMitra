import { describe, expect, it } from 'vitest';
import {
  EMAIL_MAX_LENGTH,
  emailSchema,
  normalizeEmail,
  normalizePhone,
  phoneSchema,
} from '../../src/index.js';
import { issuesOf, parseOk } from './helpers.js';

describe('normalizeEmail (ADR-0013 §4)', () => {
  it('trims and lower-cases', () => {
    expect(normalizeEmail('  Asha.NGO@Example.COM \n')).toBe('asha.ngo@example.com');
  });

  it('applies NFKC, folding full-width characters', () => {
    expect(normalizeEmail('ＡＳＨＡ@example.com')).toBe('asha@example.com');
  });

  it('keeps dots and +tags, which are distinct addresses', () => {
    expect(normalizeEmail('First.Last+Food@Gmail.com')).toBe('first.last+food@gmail.com');
    expect(normalizeEmail('firstlast@gmail.com')).not.toBe(normalizeEmail('first.last@gmail.com'));
  });

  it('is idempotent', () => {
    const once = normalizeEmail(' Ｍix.Case+Tag@Example.org ');
    expect(normalizeEmail(once)).toBe(once);
  });
});

describe('emailSchema', () => {
  it('returns the normalised address', () => {
    expect(parseOk(emailSchema, '  Donor@CEC.ac.in ')).toBe('donor@cec.ac.in');
  });

  it.each(['', '   ', 'plainaddress', '@example.com', 'user@', 'user@@example.com', 'a b@c.com'])(
    'rejects %j',
    (value) => {
      expect(issuesOf(emailSchema, value)).toEqual([':EMAIL_INVALID']);
    },
  );

  it('enforces the 254-character limit after normalisation', () => {
    const at254 = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(58)}.in`;
    expect(at254).toHaveLength(EMAIL_MAX_LENGTH);
    expect(issuesOf(emailSchema, at254)).toEqual([]);
    // 255 characters: one more letter in the last label.
    expect(issuesOf(emailSchema, at254.replace('.in', 'd.in'))).toEqual([':EMAIL_INVALID']);
    // Surrounding spaces are trimmed before the length check.
    expect(issuesOf(emailSchema, `  ${at254}  `)).toEqual([]);
  });

  it('rejects missing and non-string values', () => {
    expect(issuesOf(emailSchema, undefined)).toEqual([':REQUIRED']);
    expect(issuesOf(emailSchema, 42)).toEqual([':INVALID_TYPE']);
    expect(issuesOf(emailSchema, { $gt: '' })).toEqual([':INVALID_TYPE']);
  });
});

describe('phoneSchema (PHASE-1 D11)', () => {
  it('accepts an Indian mobile number in E.164 form', () => {
    expect(parseOk(phoneSchema, '+919876543210')).toBe('+919876543210');
  });

  it('removes spaces and hyphens', () => {
    expect(normalizePhone('+91 98765-43210')).toBe('+919876543210');
    expect(parseOk(phoneSchema, ' +91 98765 43210 ')).toBe('+919876543210');
  });

  it.each([
    '9876543210', // no country code
    '09876543210', // trunk prefix instead of +91
    '+91 5876543210', // mobile numbers start 6–9
    '+9198765432', // too short
    '+9198765432100', // too long
    '+14155550123', // not Indian
    '+91 98765 4321O', // letter O
    '(+91) 9876543210',
    '',
  ])('rejects %j', (value) => {
    expect(issuesOf(phoneSchema, value)).toEqual([':PHONE_INVALID']);
  });

  it('rejects missing and non-string values', () => {
    expect(issuesOf(phoneSchema, undefined)).toEqual([':REQUIRED']);
    expect(issuesOf(phoneSchema, 919876543210)).toEqual([':INVALID_TYPE']);
  });
});

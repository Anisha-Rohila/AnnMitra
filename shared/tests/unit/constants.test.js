import { describe, expect, it } from 'vitest';
import {
  ACCESS_TOKEN_ALGORITHM,
  ACCESS_TOKEN_TTL_SECONDS,
  ALL_PARTNER_TYPES,
  ALL_ROLES,
  API_V1_PREFIX,
  AUTH_ERROR_CODES,
  AUTH_TOKEN_PURPOSE,
  DEFAULT_LOCALE,
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  RANDOM_TOKEN_BYTES,
  REFRESH_ABSOLUTE_TTL_MS,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  REFRESH_SLIDING_TTL_MS,
  ROLES,
  SESSION_REVOKED_REASON,
  SIGNUP_ROLES,
  SUPPORTED_LOCALES,
  USER_STANDING,
  VALIDATION_CODES,
} from '../../src/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('roles', () => {
  it('defines exactly the five roles', () => {
    expect([...ALL_ROLES].sort()).toEqual(['admin', 'donor', 'ngo', 'partner', 'volunteer']);
  });

  it('never offers admin as a signup role', () => {
    expect(SIGNUP_ROLES).not.toContain(ROLES.ADMIN);
    expect([...SIGNUP_ROLES].sort()).toEqual(['donor', 'ngo', 'partner', 'volunteer']);
  });

  it('defines the two partner types', () => {
    expect([...ALL_PARTNER_TYPES].sort()).toEqual(['animal_shelter', 'compost']);
  });

  it('cannot be modified at runtime', () => {
    expect(Object.isFrozen(ROLES)).toBe(true);
    expect(Object.isFrozen(SIGNUP_ROLES)).toBe(true);
    expect(() => SIGNUP_ROLES.push('admin')).toThrow(TypeError);
  });
});

describe('lifetimes (ADR-0013 §1, PHASE-1 §6)', () => {
  it('uses a 15-minute HS256 access token', () => {
    expect(ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(ACCESS_TOKEN_ALGORITHM).toBe('HS256');
  });

  it('uses a 7-day sliding and 30-day absolute refresh lifetime', () => {
    expect(REFRESH_SLIDING_TTL_MS).toBe(7 * DAY_MS);
    expect(REFRESH_ABSOLUTE_TTL_MS).toBe(30 * DAY_MS);
    expect(REFRESH_ABSOLUTE_TTL_MS).toBeGreaterThan(REFRESH_SLIDING_TTL_MS);
  });

  it('uses 24-hour verification and 30-minute reset tokens of 256 bits', () => {
    expect(EMAIL_VERIFICATION_TTL_MS).toBe(DAY_MS);
    expect(PASSWORD_RESET_TTL_MS).toBe(30 * 60 * 1000);
    expect(RANDOM_TOKEN_BYTES * 8).toBe(256);
  });
});

describe('API and cookie constants (PHASE-1 §5.1)', () => {
  it('scopes the refresh cookie to the versioned auth path', () => {
    expect(API_V1_PREFIX).toBe('/api/v1');
    expect(REFRESH_COOKIE_PATH).toBe('/api/v1/auth');
    expect(REFRESH_COOKIE_NAME).toBe('annmitra_rt');
  });
});

describe('enumerations', () => {
  it('matches the PHASE-1 §6 model values', () => {
    expect(Object.values(USER_STANDING).sort()).toEqual(['active', 'suspended']);
    expect(Object.values(AUTH_TOKEN_PURPOSE).sort()).toEqual([
      'email_verification',
      'password_reset',
    ]);
    expect(Object.values(SESSION_REVOKED_REASON).sort()).toEqual([
      'account_suspended',
      'logout',
      'logout_all',
      'password_changed',
      'password_reset',
      'reuse_detected',
      'session_revoked',
    ]);
  });

  it('supports en, hi and pa with en as default', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en', 'hi', 'pa']);
    expect(DEFAULT_LOCALE).toBe('en');
  });

  it('contains every error code named in PHASE-1 §5', () => {
    const named = [
      'VALIDATION_ERROR',
      'AUTH_REQUIRED',
      'INVALID_CREDENTIALS',
      'INVALID_CURRENT_PASSWORD',
      'PASSWORD_UNCHANGED',
      'TOKEN_INVALID_OR_EXPIRED',
      'REFRESH_INVALID',
      'REFRESH_REUSED',
      'SESSION_EXPIRED',
      'AUTH_REAUTH_REQUIRED',
      'SESSION_NOT_FOUND',
      'FORBIDDEN',
      'EMAIL_NOT_VERIFIED',
      'ACCOUNT_SUSPENDED',
      'ORIGIN_NOT_ALLOWED',
    ];
    for (const code of named) expect(AUTH_ERROR_CODES[code]).toBe(code);
  });

  it('uses each code as its own value', () => {
    for (const [key, value] of Object.entries({ ...AUTH_ERROR_CODES, ...VALIDATION_CODES })) {
      expect(value).toBe(key);
    }
  });
});

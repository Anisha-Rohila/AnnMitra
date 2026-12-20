import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_DATA_MAX_BYTES,
  AUDIT_DATA_MAX_DEPTH,
  AUDIT_DATA_MAX_KEYS,
  InvalidAuditEntryError,
  isSensitiveKey,
  sanitizeAuditData,
} from '../../src/modules/audit/audit.sanitize.js';

const SECRET = 'S3cr3t-value-never-shown';

/** Run sanitizeAuditData and return the error, failing if it does not throw. */
function rejection(data, field = 'after') {
  try {
    sanitizeAuditData(data, field);
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidAuditEntryError);
    return error;
  }
  throw new Error('Expected sanitizeAuditData to throw');
}

/** Wrap `value` in `depth` plain objects: { l1: { l2: value } }. */
function nest(value, depth) {
  let object = value;
  for (let level = depth; level >= 1; level -= 1) object = { [`l${level}`]: object };
  return object;
}

const SENSITIVE_KEYS = [
  // Approved list (plan §2)
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'token',
  'tokenHash',
  'accessToken',
  'refreshToken',
  'secret',
  'authorization',
  'cookie',
  'set-cookie',
  // Refinement 1: snake_case and camelCase variants
  'password_hash',
  'access_token',
  'refresh_token',
  'token_hash',
  'clientSecret',
  'client_secret',
  'apiKey',
  'api_key',
  'API-KEY',
  // Case-insensitive and related names
  'PASSWORD',
  'Password_Hash',
  'ACCESS_TOKEN',
  'resetToken',
  'verification_token',
  'jwtSecret',
  'privateKey',
  'credentials',
  'passwd',
  'Set-Cookie',
];

describe('isSensitiveKey', () => {
  it.each(SENSITIVE_KEYS)('flags %s', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each(['email', 'role', 'standing', 'familyId', 'reason', 'isEmailVerified', 'language'])(
    'allows %s',
    (key) => {
      expect(isSensitiveKey(key)).toBe(false);
    },
  );
});

describe('sanitizeAuditData', () => {
  it('returns undefined for undefined', () => {
    expect(sanitizeAuditData(undefined, 'before')).toBeUndefined();
  });

  it('returns an equal deep copy of safe data', () => {
    const id = new mongoose.Types.ObjectId();
    const at = new Date('2026-12-20T10:00:00Z');
    const data = {
      standing: 'active',
      count: 3,
      verified: true,
      note: null,
      at,
      sessionId: id,
      roles: ['donor', { nested: 'ok' }],
    };
    const copy = sanitizeAuditData(data, 'after');
    expect(copy).toEqual(data);
    expect(copy).not.toBe(data);
    expect(copy.roles).not.toBe(data.roles);
    expect(copy.at).not.toBe(at);
  });

  it('drops undefined properties, as JSON does', () => {
    expect(sanitizeAuditData({ a: 1, b: undefined }, 'after')).toEqual({ a: 1 });
  });

  it('accepts a primitive at the top level', () => {
    expect(sanitizeAuditData('active', 'before')).toBe('active');
  });

  it.each(SENSITIVE_KEYS)('rejects the key %s at every depth, including inside arrays', (key) => {
    for (let depth = 0; depth < AUDIT_DATA_MAX_DEPTH; depth += 1) {
      const error = rejection(nest({ [key]: SECRET }, depth));
      expect(error.reason).toBe('SENSITIVE_KEY');
      expect(error.path.endsWith(`.${key}`)).toBe(true);
    }
    const inArray = rejection({ items: [{ ok: 1 }, { [key]: SECRET }] });
    expect(inArray.path).toBe(`after.items[1].${key}`);
  });

  it('rejects a sensitive key even when its value is empty or null', () => {
    expect(rejection({ password: null }).reason).toBe('SENSITIVE_KEY');
    expect(rejection({ token: '' }).reason).toBe('SENSITIVE_KEY');
  });

  it.each([
    ['a bcrypt $2b$ hash', '$2b$12$abcdefghijklmnopqrstuuJ8Fq1XoV8fJ1m6m6m6m6m6m6m6m6m6m'],
    ['a bcrypt $2a$ hash', '$2a$10$abcdefghijklmnopqrstuu'],
    ['a bcrypt $2y$ hash', '$2y$04$abcdefghijklmnopqrstuu'],
    ['a JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl'],
  ])('rejects %s under an innocent key', (label, value) => {
    const error = rejection({ profile: { note: value } });
    expect(error.reason).toBe('SENSITIVE_VALUE');
    expect(error.path).toBe('after.profile.note');
  });

  it.each([
    ['a function', () => 1],
    ['a symbol', Symbol('x')],
    ['a bigint', 10n],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['an invalid Date', new Date('nope')],
    ['a Map', new Map()],
    ['a class instance', new (class Thing {})()],
    ['a Buffer', Buffer.from('x')],
  ])('rejects %s as NOT_PLAIN_DATA', (label, value) => {
    expect(rejection({ value }).reason).toBe('NOT_PLAIN_DATA');
  });

  it('rejects a Mongoose document: callers pass picked fields', () => {
    const Model =
      mongoose.models.AuditSanitizeProbe ??
      mongoose.model('AuditSanitizeProbe', new mongoose.Schema({ name: String }));
    expect(rejection({ user: new Model({ name: 'x' }) }).reason).toBe('NOT_PLAIN_DATA');
    expect(rejection(new Model({ name: 'x' })).reason).toBe('NOT_PLAIN_DATA');
  });

  it('rejects $-prefixed keys', () => {
    const error = rejection({ filter: { $where: '1' } });
    expect(error.reason).toBe('OPERATOR_KEY');
    expect(error.path).toBe('after.filter.$where');
  });

  it(`accepts ${AUDIT_DATA_MAX_DEPTH} nested containers and rejects one more`, () => {
    expect(() => sanitizeAuditData(nest(1, AUDIT_DATA_MAX_DEPTH), 'after')).not.toThrow();
    expect(rejection(nest({}, AUDIT_DATA_MAX_DEPTH)).reason).toBe('TOO_DEEP');
    expect(rejection(nest([1], AUDIT_DATA_MAX_DEPTH)).reason).toBe('TOO_DEEP');
  });

  it(`accepts ${AUDIT_DATA_MAX_KEYS} keys or items and rejects one more`, () => {
    const object = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i]));
    expect(() => sanitizeAuditData(object(AUDIT_DATA_MAX_KEYS), 'after')).not.toThrow();
    expect(rejection(object(AUDIT_DATA_MAX_KEYS + 1)).reason).toBe('TOO_MANY_KEYS');
    expect(() => sanitizeAuditData(Array(AUDIT_DATA_MAX_KEYS).fill(1), 'after')).not.toThrow();
    expect(rejection(Array(AUDIT_DATA_MAX_KEYS + 1).fill(1)).reason).toBe('TOO_MANY_KEYS');
  });

  it(`rejects data over ${AUDIT_DATA_MAX_BYTES} bytes when serialised`, () => {
    const overhead = JSON.stringify({ text: '' }).length;
    expect(() =>
      sanitizeAuditData({ text: 'a'.repeat(AUDIT_DATA_MAX_BYTES - overhead) }, 'after'),
    ).not.toThrow();
    expect(rejection({ text: 'a'.repeat(AUDIT_DATA_MAX_BYTES - overhead + 1) }).reason).toBe(
      'TOO_LARGE',
    );
  });

  it('never puts the rejected value in the error', () => {
    for (const data of [
      { password: SECRET },
      { note: `$2b$12$${SECRET}` },
      { deep: { apiKey: SECRET } },
    ]) {
      const error = rejection(data);
      expect(error.message).not.toContain(SECRET);
      expect(error.path).not.toContain(SECRET);
      expect(JSON.stringify(error)).not.toContain(SECRET);
    }
  });
});

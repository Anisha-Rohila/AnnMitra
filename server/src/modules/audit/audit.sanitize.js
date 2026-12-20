import mongoose from 'mongoose';

/** Limits for `before` / `after` (milestone 1.4 plan §2). */
export const AUDIT_DATA_MAX_DEPTH = 5;
export const AUDIT_DATA_MAX_KEYS = 50;
export const AUDIT_DATA_MAX_BYTES = 8 * 1024;

/**
 * Fragments that make a key sensitive. A key is compared after lower-casing and removing
 * `_`, `-` and spaces, so `password_hash`, `passwordHash`, `Password-Hash`, `access_token`,
 * `refreshToken`, `clientSecret`, `api_key` and `set-cookie` all match. Matching is by
 * substring, so `resetToken`, `jwtSecret` or `newPassword` match too. A false positive only
 * rejects an entry; the caller then renames the field.
 * @readonly
 */
export const SENSITIVE_KEY_FRAGMENTS = Object.freeze([
  'password',
  'passwd',
  'secret',
  'token',
  'apikey',
  'privatekey',
  'credential',
  'authorization',
  'cookie',
]);

/** bcrypt hashes: `$2a$`, `$2b$`, `$2y$` followed by the cost. */
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$/;
/** A JWT: three base64url segments, the header starting `eyJ` (`{"`). */
const JWT = /^eyJ[\w-]*\.[\w-]+\.[\w-]*$/;

/**
 * An audit entry that must not be written. `reason` is a fixed code and `path` names the
 * offending field (e.g. `after.profile.password`). Neither ever contains the value.
 */
export class InvalidAuditEntryError extends Error {
  /**
   * @param {string} reason e.g. `SENSITIVE_KEY`
   * @param {string} path field path, never a value
   */
  constructor(reason, path) {
    super(`Audit entry rejected: ${reason} at ${path}`);
    this.name = 'InvalidAuditEntryError';
    this.reason = reason;
    this.path = path;
  }
}

/** @param {string} key */
export function isSensitiveKey(key) {
  const compact = key.toLowerCase().replace(/[\s_-]/g, '');
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => compact.includes(fragment));
}

/** @param {string} value */
function isSensitiveValue(value) {
  const trimmed = value.trim();
  return BCRYPT_HASH.test(trimmed) || JWT.test(trimmed);
}

/** @param {unknown} value */
function isPlainObject(value) {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * @param {unknown} value
 * @param {string} path
 * @param {number} depth nesting level of `value`'s children
 */
function copySafe(value, path, depth) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (isSensitiveValue(value)) throw new InvalidAuditEntryError('SENSITIVE_VALUE', path);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new InvalidAuditEntryError('NOT_PLAIN_DATA', path);
    return value;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new InvalidAuditEntryError('NOT_PLAIN_DATA', path);
    return new Date(value.getTime());
  }
  if (value instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(value);

  const isArray = Array.isArray(value);
  if (!isArray && !isPlainObject(value)) {
    // Functions, symbols, bigints, class instances and Mongoose documents.
    throw new InvalidAuditEntryError('NOT_PLAIN_DATA', path);
  }
  if (depth > AUDIT_DATA_MAX_DEPTH) throw new InvalidAuditEntryError('TOO_DEEP', path);

  if (isArray) {
    if (value.length > AUDIT_DATA_MAX_KEYS) throw new InvalidAuditEntryError('TOO_MANY_KEYS', path);
    return value.map((item, index) => copySafe(item, `${path}[${index}]`, depth + 1));
  }

  const keys = Object.keys(value);
  if (keys.length > AUDIT_DATA_MAX_KEYS) throw new InvalidAuditEntryError('TOO_MANY_KEYS', path);
  const copy = {};
  for (const key of keys) {
    const childPath = `${path}.${key}`;
    if (key.startsWith('$')) throw new InvalidAuditEntryError('OPERATOR_KEY', childPath);
    if (isSensitiveKey(key)) throw new InvalidAuditEntryError('SENSITIVE_KEY', childPath);
    const child = value[key];
    if (child === undefined) continue; // as in JSON
    copy[key] = copySafe(child, childPath, depth + 1);
  }
  return copy;
}

/**
 * Validate `before` or `after` and return a deep copy that is safe to store (decision A2:
 * fail closed). Only plain data is accepted: strings, finite numbers, booleans, null,
 * Dates, ObjectIds, arrays and plain objects. Callers pass picked fields, never a whole
 * Mongoose document.
 *
 * @param {unknown} data
 * @param {'before' | 'after'} field
 * @returns {unknown} the safe copy; `undefined` when `data` is `undefined`
 * @throws {InvalidAuditEntryError} for a sensitive key or value, non-plain data, `$` keys,
 *   or data beyond the depth, key-count or size limits
 */
export function sanitizeAuditData(data, field) {
  if (data === undefined) return undefined;
  const copy = copySafe(data, field, 1);
  if (Buffer.byteLength(JSON.stringify(copy), 'utf8') > AUDIT_DATA_MAX_BYTES) {
    throw new InvalidAuditEntryError('TOO_LARGE', field);
  }
  return copy;
}

import { z } from 'zod';
import { VALIDATION_CODES } from './errorCodes.js';

/** Minimum password length in Unicode code points (ADR-0013 §5). */
export const PASSWORD_MIN_LENGTH = 8;

/** Maximum password size in UTF-8 bytes: bcrypt ignores everything after 72 bytes (ADR-0013 §5). */
export const PASSWORD_MAX_BYTES = 72;

const encoder = new TextEncoder();

const isHighSurrogate = (unit) => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * Whether the string contains a lone (unpaired) UTF-16 surrogate, which cannot be encoded
 * faithfully as UTF-8. A plain loop is used instead of a regex lookbehind or
 * `String.prototype.isWellFormed`, so this runs in every browser the client supports
 * (both need Safari 16.4 or later).
 * @param {string} value
 */
export function hasUnpairedSurrogate(value) {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (isHighSurrogate(unit)) {
      if (i + 1 < value.length && isLowSurrogate(value.charCodeAt(i + 1))) {
        i += 1; // a valid pair: skip its low half
      } else {
        return true;
      }
    } else if (isLowSurrogate(unit)) {
      return true;
    }
  }
  return false;
}

/**
 * Size of a string in UTF-8 bytes, as bcrypt will see it.
 * @param {string} value
 */
export function utf8ByteLength(value) {
  return encoder.encode(value).length;
}

/**
 * Length in Unicode code points, so an emoji or a Devanagari letter counts once
 * rather than once per UTF-16 unit.
 * @param {string} value
 */
export function codePointLength(value) {
  return [...value].length;
}

/**
 * Characters that would make two different passwords hash identically:
 * - U+0000, because C-based bcrypt implementations stop reading at a NUL byte;
 * - lone surrogates, because UTF-8 encoding replaces them all with U+FFFD.
 * @param {string} value
 */
export function hasForbiddenPasswordCharacter(value) {
  return value.includes('\u0000') || hasUnpairedSurrogate(value);
}

/**
 * The policy for a *new* password (register, reset, change). No composition rules,
 * no trimming and no Unicode normalisation: the password is hashed exactly as typed.
 * @param {string} password
 * @returns {string[]} validation codes; empty when the password is acceptable
 */
export function getPasswordIssues(password) {
  const issues = [];
  if (hasForbiddenPasswordCharacter(password)) {
    issues.push(VALIDATION_CODES.PASSWORD_INVALID_CHARACTER);
  }
  if (codePointLength(password) < PASSWORD_MIN_LENGTH) {
    issues.push(VALIDATION_CODES.PASSWORD_TOO_SHORT);
  }
  if (utf8ByteLength(password) > PASSWORD_MAX_BYTES) {
    issues.push(VALIDATION_CODES.PASSWORD_TOO_LONG);
  }
  return issues;
}

/** @param {{ input: unknown }} issue */
const stringTypeError = (issue) =>
  issue.input === undefined ? VALIDATION_CODES.REQUIRED : VALIDATION_CODES.INVALID_TYPE;

/** A new password that must satisfy the full policy. */
export const newPasswordSchema = z.string({ error: stringTypeError }).superRefine((value, ctx) => {
  for (const code of getPasswordIssues(value)) {
    ctx.addIssue({ code: 'custom', message: code });
  }
});

/**
 * Problems with a password presented for checking (login, current password).
 * The length policy is *not* applied, so an account keeps working if the policy changes.
 * Rejected anyway, because bcrypt would compare something other than what was typed:
 * - characters that make different strings hash identically (NUL, unpaired surrogates);
 * - more than 72 bytes, of which bcrypt would silently compare only the first 72.
 * @param {string} password
 * @returns {string[]} validation codes; empty when the password may be checked
 */
export function getPresentedPasswordIssues(password) {
  if (password.length === 0) return [VALIDATION_CODES.REQUIRED];
  const issues = [];
  if (hasForbiddenPasswordCharacter(password)) {
    issues.push(VALIDATION_CODES.PASSWORD_INVALID_CHARACTER);
  }
  if (utf8ByteLength(password) > PASSWORD_MAX_BYTES) {
    issues.push(VALIDATION_CODES.PASSWORD_TOO_LONG);
  }
  return issues;
}

/** A password presented for checking (login, current password). */
export const presentedPasswordSchema = z
  .string({ error: stringTypeError })
  .superRefine((value, ctx) => {
    for (const code of getPresentedPasswordIssues(value)) {
      ctx.addIssue({ code: 'custom', message: code });
    }
  });

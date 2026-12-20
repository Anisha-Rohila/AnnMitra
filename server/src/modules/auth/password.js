import bcrypt from 'bcrypt';

/**
 * Hash a password with bcrypt (ADR-0003). `rounds` is 12 except under `NODE_ENV=test`
 * (ADR-0013 §7; enforced by the env validator). The shared password policy has already
 * limited the password to 72 UTF-8 bytes with no NUL, so bcrypt sees all of it.
 * @param {string} password
 * @param {number} rounds
 * @returns {Promise<string>}
 */
export function hashPassword(password, rounds) {
  return bcrypt.hash(password, rounds);
}

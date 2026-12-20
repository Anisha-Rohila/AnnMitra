import { createHash, randomBytes } from 'node:crypto';
import { RANDOM_TOKEN_BYTES } from '@annmitra/shared';

/**
 * A new random token: 256 bits, base64url (43 characters). It is sent to the user and
 * never stored; only `hashToken(token)` is stored (PHASE-1 D7, §4).
 */
export function generateToken() {
  return randomBytes(RANDOM_TOKEN_BYTES).toString('base64url');
}

/**
 * SHA-256 of a token in lower-case hex, the form the Session and AuthToken models accept.
 * @param {string} token
 */
export function hashToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

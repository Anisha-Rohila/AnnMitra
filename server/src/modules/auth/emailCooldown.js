import { createHash } from 'node:crypto';
import { normalizeEmail } from '@annmitra/shared';

/** Most accounts tracked at once (decision B7). */
export const EMAIL_COOLDOWN_MAX_KEYS = 10_000;

/** @readonly */
export const EMAIL_COOLDOWN_KINDS = Object.freeze({
  DUPLICATE_NOTICE: 'duplicate_notice',
  VERIFICATION_RESEND: 'verification_resend',
  PASSWORD_RESET: 'password_reset',
});

/**
 * Per-account email cooldown (decision B7): at most one email of each of the three kinds per
 * account per window. It complements the per-IP rate limits (milestone 1.9): requests spread
 * over many IPs still cannot flood one inbox (PHASE-1 §4).
 *
 * - **Atomic:** `tryReserve` checks and reserves in one synchronous step. Node runs it to
 *   completion, so two concurrent requests can never both get `true` for one key.
 * - **No raw email in memory:** keys are SHA-256 of `kind:normalisedEmail`.
 * - **Fail closed when full:** an active entry is never evicted. With `maxKeys` active
 *   entries, every new key is refused (no email) until entries expire. The HTTP response is
 *   unchanged, so a caller cannot see it.
 * - **Limitation (PHASE-1 §4):** per process; restarts reset it; not shared across instances.
 *
 * @param {{ windowMs: number, maxKeys?: number, now?: () => number }} options
 */
export function createEmailCooldown({
  windowMs,
  maxKeys = EMAIL_COOLDOWN_MAX_KEYS,
  now = Date.now,
}) {
  /**
   * key → expiry time. Every entry lives exactly `windowMs`, so insertion order is expiry
   * order and expired entries are always at the front.
   * @type {Map<string, number>}
   */
  const entries = new Map();

  /** @param {number} time */
  function removeExpired(time) {
    for (const [key, expiresAt] of entries) {
      if (expiresAt > time) break;
      entries.delete(key);
    }
  }

  /**
   * @param {string} kind one of EMAIL_COOLDOWN_KINDS
   * @param {string} email
   */
  function keyFor(kind, email) {
    return createHash('sha256')
      .update(`${kind}:${normalizeEmail(email)}`)
      .digest('hex');
  }

  return {
    /**
     * Reserve the right to send one email of `kind` to `email` now.
     * @param {string} kind
     * @param {string} email
     * @returns {boolean} true if the email may be sent; false during the cooldown or when full
     */
    tryReserve(kind, email) {
      const time = now();
      removeExpired(time);
      const key = keyFor(kind, email);
      if (entries.has(key)) return false;
      if (entries.size >= maxKeys) return false;
      entries.set(key, time + windowMs);
      return true;
    },

    /** Active entries after removing expired ones (for tests and diagnostics). */
    get size() {
      removeExpired(now());
      return entries.size;
    },

    /** The stored keys, for tests that check no raw email is held. */
    keys() {
      return [...entries.keys()];
    },
  };
}

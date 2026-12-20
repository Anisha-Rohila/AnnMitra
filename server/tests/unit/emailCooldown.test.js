import { describe, expect, it } from 'vitest';
import {
  EMAIL_COOLDOWN_KINDS,
  EMAIL_COOLDOWN_MAX_KEYS,
  createEmailCooldown,
} from '../../src/modules/auth/emailCooldown.js';

const WINDOW = 15 * 60 * 1000;
const { DUPLICATE_NOTICE, VERIFICATION_RESEND, PASSWORD_RESET } = EMAIL_COOLDOWN_KINDS;

/** A cooldown with a controllable clock. */
function setup(options = {}) {
  let time = 1_000_000;
  const cooldown = createEmailCooldown({ windowMs: WINDOW, now: () => time, ...options });
  return {
    cooldown,
    advance: (ms) => {
      time += ms;
    },
  };
}

describe('createEmailCooldown', () => {
  it('allows the first email, blocks a second in the window, allows again after it expires', () => {
    const { cooldown, advance } = setup();
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org')).toBe(true);
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org')).toBe(false);
    advance(WINDOW - 1);
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org')).toBe(false);
    advance(1);
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org')).toBe(true);
  });

  it('is atomic: of many back-to-back reservations for one key exactly one succeeds', async () => {
    const { cooldown } = setup();
    const results = await Promise.all(
      Array.from({ length: 50 }, async () => cooldown.tryReserve(VERIFICATION_RESEND, 'a@x.org')),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('tracks kinds and accounts separately', () => {
    const { cooldown } = setup();
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org')).toBe(true);
    expect(cooldown.tryReserve(VERIFICATION_RESEND, 'a@example.org')).toBe(true);
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'b@example.org')).toBe(true);
  });

  it('has exactly three kinds, with password reset separate from the other two', () => {
    expect(Object.values(EMAIL_COOLDOWN_KINDS).sort()).toEqual(
      ['duplicate_notice', 'password_reset', 'verification_resend'].sort(),
    );
    const { cooldown } = setup();
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org')).toBe(true);
    expect(cooldown.tryReserve(VERIFICATION_RESEND, 'a@example.org')).toBe(true);
    // Using the two registration kinds does not consume the reset allowance, and vice versa.
    expect(cooldown.tryReserve(PASSWORD_RESET, 'a@example.org')).toBe(true);
    expect(cooldown.tryReserve(PASSWORD_RESET, 'a@example.org')).toBe(false);
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'b@example.org')).toBe(true);
    expect(cooldown.tryReserve(PASSWORD_RESET, 'b@example.org')).toBe(true);
  });

  it('normalises the email, so case and spacing do not bypass it', () => {
    const { cooldown } = setup();
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org')).toBe(true);
    expect(cooldown.tryReserve(DUPLICATE_NOTICE, '  A@Example.ORG ')).toBe(false);
  });

  it('removes expired entries', () => {
    const { cooldown, advance } = setup();
    cooldown.tryReserve(DUPLICATE_NOTICE, 'a@example.org');
    advance(WINDOW / 2);
    cooldown.tryReserve(DUPLICATE_NOTICE, 'b@example.org');
    expect(cooldown.size).toBe(2);
    advance(WINDOW / 2);
    expect(cooldown.size).toBe(1); // a expired, b still active
    advance(WINDOW / 2);
    expect(cooldown.size).toBe(0);
  });

  it('defaults to 10,000 keys', () => {
    expect(EMAIL_COOLDOWN_MAX_KEYS).toBe(10_000);
  });

  describe('when full (fail closed)', () => {
    it('refuses new keys and keeps every active entry', () => {
      const { cooldown } = setup({ maxKeys: 3 });
      for (const email of ['a@x.org', 'b@x.org', 'c@x.org']) {
        expect(cooldown.tryReserve(DUPLICATE_NOTICE, email)).toBe(true);
      }
      expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'd@x.org')).toBe(false);
      expect(cooldown.tryReserve(VERIFICATION_RESEND, 'a@x.org')).toBe(false);
      expect(cooldown.size).toBe(3);
      // The active entries were not evicted: their accounts are still in cooldown.
      for (const email of ['a@x.org', 'b@x.org', 'c@x.org']) {
        expect(cooldown.tryReserve(DUPLICATE_NOTICE, email)).toBe(false);
      }
    });

    it('accepts new keys again once entries expire', () => {
      const { cooldown, advance } = setup({ maxKeys: 2 });
      cooldown.tryReserve(DUPLICATE_NOTICE, 'a@x.org');
      advance(1000);
      cooldown.tryReserve(DUPLICATE_NOTICE, 'b@x.org');
      expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'c@x.org')).toBe(false);
      advance(WINDOW - 1000); // a expires, b does not
      expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'c@x.org')).toBe(true);
      expect(cooldown.tryReserve(DUPLICATE_NOTICE, 'd@x.org')).toBe(false);
    });
  });

  it('stores only hashes, never the raw email', () => {
    const { cooldown } = setup();
    cooldown.tryReserve(DUPLICATE_NOTICE, 'secret.person@example.org');
    const keys = cooldown.keys();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(keys)).not.toMatch(/secret|example/);
  });
});

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as shared from '../../src/index.js';
import {
  ALL_FOOD_CATEGORIES,
  ALL_STORAGE_CONDITIONS,
  ALLERGENS,
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  DECLARATION_VERSIONS,
  DONATION_STATUS,
  DONATION_TRANSITIONS,
  DONATION_VALIDATION_CODES,
  VALIDATION_CODES,
  canTransition,
  currentDeclarationVersion,
  isCurrentDeclarationVersion,
} from '../../src/index.js';

describe('approved lists (ADR-0015 D2)', () => {
  it('has exactly the owner-approved categories; P1 is not added', () => {
    expect(ALL_FOOD_CATEGORIES).toEqual([
      'cooked_meal',
      'bread_roti',
      'rice_grains',
      'sweets_bakery',
      'dairy',
      'raw_produce',
      'packaged_sealed',
    ]);
    expect(ALL_FOOD_CATEGORIES).not.toContain('cooked_gravy_dish');
    expect(ALL_FOOD_CATEGORIES).not.toContain('cooked_dry_dish');
  });

  it('has the four storage conditions and the eight allergen groups', () => {
    expect(ALL_STORAGE_CONDITIONS).toEqual([
      'room_temperature',
      'hot_held',
      'refrigerated',
      'frozen',
    ]);
    expect(ALLERGENS).toHaveLength(8);
  });

  it('freezes every exported list', () => {
    for (const [name, value] of Object.entries(shared)) {
      if (
        value !== null &&
        typeof value === 'object' &&
        !(value instanceof RegExp) &&
        !('safeParse' in value)
      ) {
        expect(Object.isFrozen(value), name).toBe(true);
      }
    }
    expect(Object.isFrozen(DONATION_TRANSITIONS.listed)).toBe(true);
  });

  it('adds codes that collide with no existing Phase 1–3 code value', () => {
    const existing = new Set([
      ...Object.values(VALIDATION_CODES),
      ...Object.values(AUTH_ERROR_CODES),
      ...Object.values(API_ERROR_CODES),
    ]);
    for (const code of Object.values(DONATION_VALIDATION_CODES)) {
      expect(existing.has(code), code).toBe(false);
    }
    for (const [key, value] of Object.entries(DONATION_VALIDATION_CODES)) expect(value).toBe(key);
  });

  it('exports every donation name from the package entry (no export-name collision)', async () => {
    const donations = await import('../../src/donations/index.js');
    for (const name of Object.keys(donations)) expect(shared[name], name).toBe(donations[name]);
  });
});

describe('donation transitions (PHASE-4 §5)', () => {
  it.each([
    ['listed', 'cancelled', true],
    ['listed', 'expired', true],
    ['listed', 'listed', false],
    ['cancelled', 'listed', false],
    ['cancelled', 'expired', false],
    ['expired', 'listed', false],
    ['expired', 'cancelled', false],
    ['__proto__', 'cancelled', false],
    ['constructor', 'cancelled', false],
    ['hasOwnProperty', 'listed', false],
    [undefined, 'cancelled', false],
    [{ toString: () => 'listed' }, 'cancelled', false],
  ])('%s → %s: %s', (from, to, allowed) => {
    expect(canTransition(from, to)).toBe(allowed);
  });

  it('defines a row for every status', () => {
    expect(Object.keys(DONATION_TRANSITIONS).sort()).toEqual(Object.values(DONATION_STATUS).sort());
  });
});

/**
 * SHA-256 of every recorded declaration text (ADR-0015 D9). `2026-12-v1` is the owner-chosen
 * Q13 text (college project, 2026-12-25; not legal approval). Adding or changing a version
 * without pinning its hash here fails this test.
 */
const PINNED_DECLARATION_HASHES = Object.freeze({
  '2026-12-v1': 'dccc104a4e51e15e3ff720743fafb8b777c77c734edd26adc9b3c6fb190390bb',
});

describe('declaration versions (ADR-0015 D9)', () => {
  it('has exactly one version, 2026-12-v1, which is current, in a frozen map', () => {
    expect(Object.keys(DECLARATION_VERSIONS)).toEqual(['2026-12-v1']);
    expect(Object.isFrozen(DECLARATION_VERSIONS)).toBe(true);
    expect(currentDeclarationVersion()).toBe('2026-12-v1');
  });

  it('holds the Q13 text as one exact paragraph, making no certification claim', () => {
    const text = DECLARATION_VERSIONS['2026-12-v1'];
    expect(text.startsWith('I confirm that I am authorised to donate this food')).toBe(true);
    expect(text.endsWith('I remain responsible for the information and food I provide.')).toBe(
      true,
    );
    expect(text).toContain('does not certify food as safe');
    expect(text).not.toMatch(/\n|FSSAI|certified|legally approved/i);
  });

  it.each([
    ['the current version', '2026-12-v1', true],
    ['a missing version', undefined, false],
    ['null', null, false],
    ['an empty string', '', false],
    ['an unknown version', '2026-12-v2', false],
    ['a near miss (case)', '2026-12-V1', false],
    ['a near miss (spacing)', ' 2026-12-v1', false],
    ['the text instead of the id', 'I confirm that I am authorised to donate this food', false],
    ['a prototype key', 'toString', false],
    ['a non-string', 1, false],
  ])('accepts only the current version: %s', (_, version, expected) => {
    expect(isCurrentDeclarationVersion(version)).toBe(expected);
  });

  it('pins the hash of every approved text', () => {
    const hashes = Object.fromEntries(
      Object.entries(DECLARATION_VERSIONS).map(([id, text]) => [
        id,
        createHash('sha256').update(text, 'utf8').digest('hex'),
      ]),
    );
    expect(hashes).toEqual(PINNED_DECLARATION_HASHES);
  });

  it('uses only the newest version of an injected fixture map', () => {
    const fixture = Object.freeze({
      'fixture-v1': 'old fixture text',
      'fixture-v2': 'fixture text',
    });
    expect(currentDeclarationVersion(fixture)).toBe('fixture-v2');
    expect(isCurrentDeclarationVersion('fixture-v2', fixture)).toBe(true);
    expect(isCurrentDeclarationVersion('fixture-v1', fixture)).toBe(false);
    expect(isCurrentDeclarationVersion('toString', fixture)).toBe(false);
  });
});

describe('DONATION_PHOTO_LIMITS', () => {
  it('is the single, frozen photo limit (ADR-0015 D5): 4 files of at most 5 MiB', () => {
    expect(shared.DONATION_PHOTO_LIMITS).toEqual({ maxFiles: 4, maxBytes: 5 * 1024 * 1024 });
    expect(Object.isFrozen(shared.DONATION_PHOTO_LIMITS)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  SUPPORTED_LOCALES,
  SYSTEM_CONFIG_KEYS,
  VALIDATION_CODES,
} from '@annmitra/shared';
import en from './locales/en.js';
import hi from './locales/hi.js';
import pa from './locales/pa.js';
import { selectableLocales } from './index.js';

/** Every key path of a nested dictionary. */
const keysOf = (object, prefix = '') =>
  Object.entries(object).flatMap(([key, value]) =>
    value && typeof value === 'object' ? keysOf(value, `${prefix}${key}.`) : [`${prefix}${key}`],
  );

describe('English covers every server code (PHASE-1 §10)', () => {
  it.each([...Object.values(AUTH_ERROR_CODES), ...Object.values(API_ERROR_CODES)])(
    'errors.%s',
    (code) => expect(typeof en.errors[code]).toBe('string'),
  );
  it.each(Object.values(VALIDATION_CODES))('validation.%s', (code) => {
    expect(typeof en.validation[code]).toBe('string');
  });
  it.each(SYSTEM_CONFIG_KEYS)('admin.settings.%s', (key) => {
    expect(typeof en.admin.settings[key]).toBe('string');
  });
});

describe('drafts (ADR-0009)', () => {
  it('Hindi and Punjabi only use keys that exist in English', () => {
    const english = new Set(keysOf(en));
    for (const draft of [hi, pa]) {
      expect(keysOf(draft).filter((key) => !english.has(key))).toEqual([]);
    }
  });

  it('without preview, only published locales are offered', () => {
    expect(selectableLocales(['en'], false)).toEqual([{ locale: 'en', draft: false }]);
    expect(selectableLocales(['en', 'pa'], false).map((l) => l.locale)).toEqual(['en', 'pa']);
  });

  it('with preview, drafts are offered and marked', () => {
    expect(selectableLocales(['en'], true)).toEqual(
      SUPPORTED_LOCALES.map((locale) => ({ locale, draft: locale !== 'en' })),
    );
  });
});

describe('Phase 5 copy (ADR-0016) in every locale', () => {
  const PHASE5 = (dict) =>
    [
      ...keysOf(dict.offers ?? {}, 'offers.'),
      ...keysOf(dict.allocation ?? {}, 'allocation.'),
      ...['nav.offers', 'nav.adminAllocation'].filter(
        (k) => dict.nav?.[k.split('.')[1]] !== undefined,
      ),
      ...['OFFER_STATE_CONFLICT', 'DONATION_STATE_CONFLICT', 'SAFETY_RECHECK_FAILED']
        .filter((code) => dict.errors?.[code] !== undefined)
        .map((code) => `errors.${code}`),
    ].sort();
  const valueAt = (dict, path) => path.split('.').reduce((node, key) => node?.[key], dict);
  const placeholders = (text) => [...String(text).matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort();

  it.each([
    ['hi', hi],
    ['pa', pa],
  ])('%s has every Phase 5 key English has, with the same placeholders', (_locale, draft) => {
    const english = PHASE5(en);
    expect(english.length).toBeGreaterThan(40);
    expect(PHASE5(draft)).toEqual(english);
    for (const key of english) {
      expect(placeholders(valueAt(draft, key)), key).toEqual(placeholders(valueAt(en, key)));
    }
  });

  it('covers every decline reason and offer status', async () => {
    const { ALL_DECLINE_REASONS, ALL_OFFER_STATUSES } = await import('@annmitra/shared');
    for (const dict of [en, hi, pa]) {
      expect(Object.keys(dict.offers.reasons).sort()).toEqual([...ALL_DECLINE_REASONS].sort());
      expect(Object.keys(dict.offers.statuses).sort()).toEqual([...ALL_OFFER_STATUSES].sort());
    }
  });
});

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

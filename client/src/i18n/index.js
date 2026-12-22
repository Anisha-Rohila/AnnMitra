import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { create } from 'zustand';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@annmitra/shared';
import en from './locales/en.js';
import hi from './locales/hi.js';
import pa from './locales/pa.js';

/*
 * i18n with publication gating (ADR-0009). English is published; Hindi and Punjabi are
 * drafts. The language list offers only published locales, except in development or a
 * non-production build with VITE_I18N_PREVIEW=true, where drafts are marked "(draft)".
 * The published list comes from the server (`GET /config/public`).
 */

const STORAGE_KEY = 'annmitra.language';

/** Whether draft locales may be shown (never in a production build). */
export const draftPreview =
  import.meta.env.DEV ||
  (import.meta.env.MODE !== 'production' && import.meta.env.VITE_I18N_PREVIEW === 'true');

export const useLocaleStore = create(() => ({ published: [DEFAULT_LOCALE] }));

/** @param {string[]} published */
export function setPublishedLocales(published) {
  const valid = SUPPORTED_LOCALES.filter((locale) => published.includes(locale));
  useLocaleStore.setState({ published: valid.includes(DEFAULT_LOCALE) ? valid : [DEFAULT_LOCALE] });
  // A language that is no longer published falls back to English.
  if (!isSelectable(i18n.language)) changeLanguage(DEFAULT_LOCALE);
}

/**
 * @param {string} locale
 * @param {boolean} [preview] whether drafts may be shown (tests pass it explicitly)
 */
export function isSelectable(locale, preview = draftPreview) {
  return (
    SUPPORTED_LOCALES.includes(locale) &&
    (preview || useLocaleStore.getState().published.includes(locale))
  );
}

/**
 * Locales the switcher offers, with whether each is a draft.
 * @param {string[]} [published]
 * @param {boolean} [preview]
 */
export function selectableLocales(
  published = useLocaleStore.getState().published,
  preview = draftPreview,
) {
  return SUPPORTED_LOCALES.filter((locale) => preview || published.includes(locale)).map(
    (locale) => ({ locale, draft: !published.includes(locale) }),
  );
}

/** @param {string} locale */
export function changeLanguage(locale) {
  const next = isSelectable(locale) ? locale : DEFAULT_LOCALE;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this visit.
  }
  return i18n.changeLanguage(next);
}

function initialLanguage() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && isSelectable(stored)) return stored;
  } catch {
    // ignore
  }
  return DEFAULT_LOCALE;
}

i18n.on('languageChanged', (locale) => {
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
});

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, hi: { translation: hi }, pa: { translation: pa } },
  lng: initialLanguage(),
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: [...SUPPORTED_LOCALES],
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;

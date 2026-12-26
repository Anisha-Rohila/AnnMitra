import { RULE_LIMITS } from '@annmitra/shared';
import i18n from '../../i18n/index.js';
import en from '../../i18n/locales/en.js';

/*
 * Phase 4 donation and rule copy (ADR-0015 D15). The words live in the i18n catalogue
 * (`i18n/locales/en.js`, key `donations`); these exports are live views of it, so every read
 * returns the current language, falling back to English (ADR-0009). Pages subscribe with
 * `useTranslation()` so a language change re-renders them.
 *
 * Rules (ADR-0015 D15, tested in copy.test.js):
 * - Never call food "safe", "verified", "certified", "approved" or "checked".
 * - `safeUntil` is the "donor-declared use-by time"; a package's date is its "label Use-by date".
 * - Best Before is never presented as a deadline.
 */

/** One catalogue string in the current language. */
export const tDonation = (key, options) => i18n.t(`donations.${key}`, options);

const PLURAL = /_(zero|one|two|few|many|other)$/;

/**
 * A frozen view of the catalogue branch at `path`: each string is a getter that reads the
 * current language; nested branches are views too. `extra` adds functions for strings that
 * take values (interpolation or plurals); their plural variants are not exposed as keys.
 * @param {string} path
 * @param {Record<string, unknown>} [extra]
 */
function view(path, extra = {}) {
  const branch = path.split('.').reduce((node, key) => node[key], en.donations);
  const out = {};
  for (const [key, value] of Object.entries(branch)) {
    if (PLURAL.test(key) || key in extra) continue;
    const full = `${path}.${key}`;
    if (value && typeof value === 'object') {
      Object.defineProperty(out, key, { enumerable: true, value: view(full) });
    } else {
      Object.defineProperty(out, key, { enumerable: true, get: () => tDonation(full) });
    }
  }
  Object.defineProperties(out, Object.getOwnPropertyDescriptors(extra));
  return Object.freeze(out);
}

export const CATEGORY_LABELS = view('categories');
export const STORAGE_LABELS = view('storage');
export const ALLERGEN_LABELS = view('allergens');

/** General labels, including the disclaimer and the whole-request fallback. */
export const LABELS = view('labels', {
  removePhoto: (index) => tDonation('labels.removePhoto', { index }),
  photoPreview: (n) => tDonation('labels.photoPreview', { n }),
});

/** Messages for the codes the safety check, schemas and APIs can return. */
export const CODE_MESSAGES = view('codes', {
  get MAX_HOURS_INVALID() {
    return tDonation('codes.MAX_HOURS_INVALID', { max: RULE_LIMITS.maxHoursMax });
  },
  get CITATIONS_INVALID() {
    return tDonation('codes.CITATIONS_INVALID', { max: RULE_LIMITS.citationsMax });
  },
});

const hasMessage = (code) => Object.prototype.hasOwnProperty.call(CODE_MESSAGES, code);

/** Field message for a code: no code → undefined (no error shown); unknown → generic. */
export const messageFor = (code) =>
  code ? (hasMessage(code) ? CODE_MESSAGES[code] : LABELS.fieldFallback) : undefined;

/**
 * Message for a whole failed request: the known message, else `LABELS.requestFailed`. Never
 * the field fallback, which would point at a field that does not exist.
 * @param {string | undefined} code
 */
export const requestMessageFor = (code) =>
  code && hasMessage(code) ? CODE_MESSAGES[code] : LABELS.requestFailed;

/** Post-food form copy. */
export const FORM_LABELS = view('form', {
  item: (n) => tDonation('form.item', { n }),
  removeItem: (n) => tDonation('form.removeItem', { n }),
  reviewPeople: (count) => tDonation('form.reviewPeople', { count }),
  fixErrors: (count) => tDonation('form.fixErrors', { count }),
});

/** Voice input (ADR-0015 D8). The browser's service may process speech; never claim otherwise. */
export const VOICE_LABELS = view('voice', {
  // Each name starts with the visible word (Speak, Stop, Cancel): WCAG 2.5.3 label in name.
  start: (field) => tDonation('voice.start', { field }),
  stop: (field) => tDonation('voice.stop', { field }),
  cancel: (field) => tDonation('voice.cancel', { field }),
});

export const COUNTDOWN_LABELS = view('countdown', {
  hoursMinutes: (hours, minutes) => tDonation('countdown.hoursMinutes', { hours, minutes }),
  minutesSeconds: (minutes, seconds) => tDonation('countdown.minutesSeconds', { minutes, seconds }),
  hours: (n) => tDonation('countdown.hours', { n }),
  minutes: (n) => tDonation('countdown.minutes', { n }),
  announce: (label, bound) => tDonation('countdown.announce', { label, bound }),
});

export const STATUS_LABELS = view('statuses');
export const LIST_LABELS = view('list', {
  page: (page, pages) => tDonation('list.page', { page, pages }),
});
export const POST_FOOD_LABELS = view('postFood');
export const MY_DONATIONS_LABELS = view('myDonations');
export const RULES_PAGE_LABELS = view('rulesPage');
export const PANEL_LABELS = view('panel');
export const BASIS_LABELS = view('bases');
export const HISTORY_LABELS = view('history', {
  hours: (hours) => tDonation('history.hours', { hours }),
  activeWithReference: (reference) => tDonation('history.activeWithReference', { reference }),
});
export const RULE_FORM_LABELS = view('ruleForm', {
  newVersionFor: (pair) => tDonation('ruleForm.newVersionFor', { pair }),
  citation: (n) => tDonation('ruleForm.citation', { n }),
});
export const ACTIVATION_LABELS = view('activation', {
  hoursAfterPreparation: (hours) => tDonation('activation.hoursAfterPreparation', { hours }),
});

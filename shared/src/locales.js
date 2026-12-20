/**
 * Locales a user may store as a language preference (REQUIREMENTS §6).
 * Whether a locale is *published* is a separate, admin-controlled setting (ADR-0009).
 * @readonly
 */
export const SUPPORTED_LOCALES = Object.freeze(['en', 'hi', 'pa']);

export const DEFAULT_LOCALE = 'en';

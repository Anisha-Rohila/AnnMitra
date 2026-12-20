import { AUTH_ERROR_CODES } from '@annmitra/shared';
import { ApiError } from './api.js';

/**
 * The translated message for an error from `apiRequest`.
 * @param {(key: string, options?: object) => string} t
 * @param {unknown} error
 */
export function errorMessage(t, error) {
  if (error instanceof ApiError) {
    if (error.code === AUTH_ERROR_CODES.RATE_LIMITED && error.retryAfter) {
      return t('errors.RATE_LIMITED_AFTER', {
        minutes: Math.max(1, Math.ceil(error.retryAfter / 60)),
      });
    }
    return t(`errors.${error.code}`, { defaultValue: t('errors.INTERNAL_ERROR') });
  }
  return t('errors.INTERNAL_ERROR');
}

/**
 * Put server `details` on the matching form fields (React Hook Form `setError`). Returns
 * true when at least one field received an error.
 * @param {unknown} error
 * @param {(name: string, error: { type: string, message: string }) => void} setError
 * @param {string[]} fieldNames fields the form has
 */
export function applyFieldErrors(error, setError, fieldNames) {
  if (!(error instanceof ApiError) || error.details.length === 0) return false;
  let applied = false;
  for (const { path, code } of error.details) {
    const name = fieldNames.find((field) => path === field || path.startsWith(`${field}.`));
    if (name) {
      setError(path === name ? name : path, { type: 'server', message: code });
      applied = true;
    }
  }
  return applied;
}

/**
 * Field error text: form messages are validation codes, translated here.
 * @param {(key: string) => string} t
 * @param {{ message?: string } | undefined} fieldError
 */
export function fieldErrorText(t, fieldError) {
  if (!fieldError?.message) return undefined;
  return t(`validation.${fieldError.message}`, { defaultValue: t('validation.INVALID_TYPE') });
}

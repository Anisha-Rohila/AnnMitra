import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { applyFieldErrors } from '../../lib/errors.js';

/**
 * React Hook Form with a shared Zod schema (the server's own rules) and server-error
 * handling: field `details` go to their fields; anything else becomes `formError`.
 * @param {import('zod').ZodType} schema
 * @param {object} defaultValues
 */
export function useApiForm(schema, defaultValues) {
  const form = useForm({ resolver: zodResolver(schema), defaultValues, mode: 'onTouched' });
  const [formError, setFormError] = useState(null);

  /** Wrap a submit handler: clears the old error and maps the new one. */
  const submitWith = (handler) =>
    form.handleSubmit(async (values) => {
      setFormError(null);
      try {
        await handler(values);
      } catch (error) {
        applyFieldErrors(error, form.setError, Object.keys(defaultValues));
        setFormError(error);
      }
    });

  return { form, formError, setFormError, submitWith };
}

let taken = null;

/**
 * Read `#token=…` from the address, then remove it before any request (PHASE-1 §10). The
 * token is kept in memory for this page, so a repeated call (React StrictMode runs
 * initialisers twice in development) still gets it.
 */
export function takeTokenFromHash() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search,
    );
  }
  if (token) {
    taken = { path: window.location.pathname, token };
    return token;
  }
  return taken?.path === window.location.pathname ? taken.token : null;
}

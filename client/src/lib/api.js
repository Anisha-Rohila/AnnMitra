import { API_V1_PREFIX, AUTH_ERROR_CODES } from '@annmitra/shared';
import { clearSession, getAccessToken, requireReauth, setSession } from '../stores/authStore.js';

/**
 * HTTP client for `/api/v1` (PHASE-1 §5, §10; PHASE-2 §5).
 * - Sends the access token from memory and the refresh cookie (`credentials: 'include'`).
 * - Turns every error into an `ApiError` with the server's code, never a server message.
 * - On 401 `AUTH_REQUIRED` it refreshes once (single-flight) and retries the request once.
 */

export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {{ details?: Array<{ path: string, code: string }>, retryAfter?: number | null }} [extra]
   */
  constructor(status, code, { details = [], retryAfter = null } = {}) {
    super(code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

/** A network failure (offline, server unreachable). */
export const NETWORK_ERROR = 'NETWORK_ERROR';

/** @param {Response} response */
async function toApiError(response) {
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON (e.g. a proxy error page): use the status only.
  }
  const code = typeof body?.error?.code === 'string' ? body.error.code : 'INTERNAL_ERROR';
  const details = Array.isArray(body?.error?.details) ? body.error.details : [];
  const header = Number(response.headers.get('Retry-After'));
  return new ApiError(response.status, code, {
    details,
    retryAfter: Number.isFinite(header) && header > 0 ? header : null,
  });
}

/** @param {string} path @param {RequestInit} init */
async function send(path, init) {
  try {
    return await fetch(`${API_V1_PREFIX}${path}`, { credentials: 'include', ...init });
  } catch {
    throw new ApiError(0, NETWORK_ERROR);
  }
}

/** Codes after which the refresh cookie is gone: the user must sign in again. */
const SIGNED_OUT_CODES = new Set([
  AUTH_ERROR_CODES.REFRESH_INVALID,
  AUTH_ERROR_CODES.REFRESH_REUSED,
  AUTH_ERROR_CODES.SESSION_EXPIRED,
  AUTH_ERROR_CODES.AUTH_REAUTH_REQUIRED,
  AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
]);

/** One `POST /auth/refresh`. Returns the new access token, or null when signed out. */
async function refreshOnce() {
  const response = await send('/auth/refresh', { method: 'POST' });
  if (response.ok) {
    const body = await response.json();
    setSession({ accessToken: body.accessToken, user: body.user });
    return body.accessToken;
  }
  const error = await toApiError(response);
  if (error.code === AUTH_ERROR_CODES.AUTH_REAUTH_REQUIRED) {
    requireReauth();
    return null;
  }
  if (SIGNED_OUT_CODES.has(error.code) || error.status === 401) {
    // No cookie at all on first load is simply "not signed in", not an error to show.
    const quiet = error.code === AUTH_ERROR_CODES.REFRESH_INVALID;
    clearSession(quiet ? null : error.code);
    return null;
  }
  // 429, 500, offline: the session may still be valid; let the caller report it.
  throw error;
}

let inFlight = null;

/**
 * Refresh the session, at most once at a time (ADR-0013): concurrent callers in a tab share
 * one promise, and tabs take turns through a Web Locks API lock, so two tabs never present
 * the same refresh token (which the server would treat as reuse). Never retried.
 * @returns {Promise<string | null>} the new access token, or null when signed out
 */
export function refreshSession() {
  if (!inFlight) {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    const run = locks?.request
      ? locks.request('annmitra-refresh', () => refreshOnce())
      : refreshOnce();
    inFlight = Promise.resolve(run).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

/**
 * Call the API.
 * @param {string} path below `/api/v1`, e.g. `/users/me`
 * @param {{ method?: string, body?: unknown, form?: FormData, auth?: boolean,
 *   as?: 'json' | 'blob', headers?: Record<string, string> }} [options]
 *   `headers`: extra request headers (e.g. `Idempotency-Key`). They are sent unchanged on the
 *   retry after a token refresh, and cannot replace `Authorization` or `Content-Type`.
 */
export async function apiRequest(
  path,
  { method = 'GET', body, form, auth = true, as = 'json', headers: extraHeaders } = {},
) {
  const build = () => {
    const headers = {};
    for (const [name, value] of Object.entries(extraHeaders ?? {})) {
      if (!/^(authorization|content-type)$/i.test(name)) headers[name] = value;
    }
    const token = auth ? getAccessToken() : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    const init = { method, headers };
    if (form) init.body = form;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return init;
  };

  let response = await send(path, build());
  if (auth && response.status === 401) {
    const error = await toApiError(response.clone());
    if (error.code === AUTH_ERROR_CODES.AUTH_REQUIRED) {
      const token = await refreshSession();
      if (!token) throw error;
      response = await send(path, build());
    }
  }
  if (!response.ok) {
    const error = await toApiError(response);
    if (error.code === AUTH_ERROR_CODES.ACCOUNT_SUSPENDED) clearSession(error.code);
    throw error;
  }
  if (response.status === 204 || response.status === 202) {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
  if (as === 'blob') {
    return {
      blob: await response.blob(),
      disposition: response.headers.get('Content-Disposition'),
    };
  }
  return response.json();
}

/** Sign in: stores the token in memory; the refresh cookie is set by the server. */
export async function signIn(credentials) {
  const body = await apiRequest('/auth/login', { method: 'POST', body: credentials, auth: false });
  setSession({ accessToken: body.accessToken, user: body.user });
  return body.user;
}

/** Sign out this device. Works with an expired access token (cookie + Origin only). */
export async function signOut() {
  try {
    await apiRequest('/auth/logout', { method: 'POST', auth: false });
  } finally {
    clearSession(null);
  }
}

/** Sign out every device. */
export async function signOutEverywhere() {
  try {
    await apiRequest('/auth/logout-all', { method: 'POST' });
  } finally {
    clearSession(null);
  }
}

/** Download a protected document and hand it to the browser as a file. */
export async function downloadDocument(path, fallbackName) {
  const { blob, disposition } = await apiRequest(path, { as: 'blob' });
  const match = /filename\*=UTF-8''([^;]+)/.exec(disposition ?? '');
  const name = match ? decodeURIComponent(match[1]) : fallbackName;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

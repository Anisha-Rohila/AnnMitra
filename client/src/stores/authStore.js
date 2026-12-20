import { create } from 'zustand';

/**
 * Auth state (ADR-0003, PHASE-1 §10). The access token lives only in memory: never in
 * localStorage, sessionStorage or a script-readable cookie. A reload signs the tab in again
 * through the HttpOnly refresh cookie.
 *
 * status: `unknown` until the start-up refresh answers, then `signedIn` or `signedOut`;
 * `reauth` when the session reached its 30-day limit: the page stays (with its unsaved form)
 * and a dialog asks for the password again (PHASE-1 §10).
 */
const initial = { status: 'unknown', accessToken: null, user: null, reason: null };

export const useAuthStore = create(() => ({ ...initial }));

/** @param {{ accessToken: string, user?: object }} session */
export function setSession({ accessToken, user }) {
  useAuthStore.setState((state) => ({
    status: 'signedIn',
    accessToken,
    user: user ?? state.user,
    reason: null,
  }));
}

/** @param {object} user the latest user object (e.g. after a profile change) */
export function setUser(user) {
  useAuthStore.setState({ user });
}

/** @param {string | null} [reason] an error code explaining why, shown on the login page */
export function clearSession(reason = null) {
  useAuthStore.setState({ status: 'signedOut', accessToken: null, user: null, reason });
}

/** Keep the user and the page, but ask for the password before the next request. */
export function requireReauth() {
  useAuthStore.setState((state) =>
    state.user
      ? { status: 'reauth', accessToken: null, reason: 'AUTH_REAUTH_REQUIRED' }
      : { status: 'signedOut', accessToken: null, user: null, reason: 'AUTH_REAUTH_REQUIRED' },
  );
}

/** Tests only: back to the start-up state. */
export function resetAuth() {
  useAuthStore.setState({ ...initial });
}

export const getAccessToken = () => useAuthStore.getState().accessToken;

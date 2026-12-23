import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, refreshSession, signIn, signOut } from './api.js';
import { setSession, useAuthStore } from '../stores/authStore.js';
import { mockApi, userFixture } from '../test/mockApi.js';

const refreshed = (token = 'new-token') => ({
  body: { accessToken: token, expiresIn: 900, user: userFixture() },
});

beforeEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('apiRequest', () => {
  it('sends extra headers, keeps them on the refresh retry, and never lets them replace auth', async () => {
    let first = true;
    const { calls } = mockApi({
      'POST /donations': () => {
        if (first) {
          first = false;
          return { status: 401, body: { error: { code: 'AUTH_REQUIRED' } } };
        }
        return { status: 201, body: { ok: true } };
      },
      'POST /auth/refresh': refreshed('fresh'),
    });
    setSession({ accessToken: 'stale', user: userFixture() });
    await apiRequest('/donations', {
      method: 'POST',
      body: { a: 1 },
      headers: {
        'Idempotency-Key': 'key-12345678',
        Authorization: 'Bearer evil',
        'content-type': 'text/plain',
      },
    });
    const posts = calls.filter((c) => c.path === '/donations');
    expect(posts).toHaveLength(2);
    expect(posts.map((c) => c.headers['Idempotency-Key'])).toEqual([
      'key-12345678',
      'key-12345678',
    ]);
    expect(posts.map((c) => c.headers.Authorization)).toEqual(['Bearer stale', 'Bearer fresh']);
    expect(posts.every((c) => c.headers['Content-Type'] === 'application/json')).toBe(true);
    expect(posts.every((c) => !('content-type' in c.headers))).toBe(true);
  });

  it('sends no extra headers when none are given (unchanged behaviour)', async () => {
    const { calls } = mockApi({ 'GET /users/me': { body: { profile: {} } } });
    setSession({ accessToken: 'abc', user: userFixture() });
    await apiRequest('/users/me');
    expect(Object.keys(calls[0].headers)).toEqual(['Authorization']);
  });
  it('sends the in-memory token and the cookie (credentials: include)', async () => {
    const { calls } = mockApi({ 'GET /users/me': { body: { profile: {} } } });
    setSession({ accessToken: 'abc', user: userFixture() });
    await apiRequest('/users/me');
    expect(calls[0].headers.Authorization).toBe('Bearer abc');
    expect(calls[0].credentials).toBe('include');
  });

  it('turns an error body into an ApiError with code, details and Retry-After', async () => {
    mockApi({
      'POST /auth/login': {
        status: 429,
        body: { error: { code: 'RATE_LIMITED' } },
        headers: { 'Retry-After': '120' },
      },
    });
    const error = await apiRequest('/auth/login', { method: 'POST', body: {}, auth: false }).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: 'RATE_LIMITED', retryAfter: 120 });
  });

  it('reports a network failure as NETWORK_ERROR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    const error = await apiRequest('/config/public', { auth: false }).catch((e) => e);
    expect(error.code).toBe('NETWORK_ERROR');
  });
});

describe('refresh (ADR-0013 single flight)', () => {
  it('concurrent 401s cause exactly one refresh, then each request is retried once', async () => {
    let refreshes = 0;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const { calls } = mockApi({
      'POST /auth/refresh': async () => {
        refreshes += 1;
        await gate;
        return refreshed('fresh');
      },
      'GET /users/me': (body, call) =>
        call.headers.Authorization === 'Bearer fresh'
          ? { body: { profile: { ok: true } } }
          : { status: 401, body: { error: { code: 'AUTH_REQUIRED' } } },
    });
    setSession({ accessToken: 'stale', user: userFixture() });
    const requests = [1, 2, 3].map(() => apiRequest('/users/me'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    const results = await Promise.all(requests);
    expect(refreshes).toBe(1);
    expect(results.every((r) => r.profile.ok)).toBe(true);
    expect(calls.filter((c) => c.path === '/users/me')).toHaveLength(6);
  });

  it('retries a request only once, and never retries a refresh', async () => {
    let refreshes = 0;
    const { calls } = mockApi({
      'POST /auth/refresh': () => {
        refreshes += 1;
        return refreshed();
      },
      'GET /users/me': { status: 401, body: { error: { code: 'AUTH_REQUIRED' } } },
    });
    setSession({ accessToken: 'stale', user: userFixture() });
    const error = await apiRequest('/users/me').catch((e) => e);
    expect(error.code).toBe('AUTH_REQUIRED');
    expect(refreshes).toBe(1);
    expect(calls.filter((c) => c.path === '/users/me')).toHaveLength(2);
  });

  it('holds a Web Locks lock around the refresh when available', async () => {
    const request = vi.fn((name, callback) => callback());
    vi.stubGlobal('navigator', { ...navigator, locks: { request } });
    mockApi({ 'POST /auth/refresh': refreshed() });
    await refreshSession();
    expect(request).toHaveBeenCalledWith('annmitra-refresh', expect.any(Function));
  });

  it.each([
    ['REFRESH_INVALID', 401, 'signedOut', null],
    ['SESSION_EXPIRED', 401, 'signedOut', 'SESSION_EXPIRED'],
    ['REFRESH_REUSED', 401, 'signedOut', 'REFRESH_REUSED'],
    ['ACCOUNT_SUSPENDED', 403, 'signedOut', 'ACCOUNT_SUSPENDED'],
  ])('%s signs the tab out with the right reason', async (code, status, expected, reason) => {
    mockApi({ 'POST /auth/refresh': { status, body: { error: { code } } } });
    setSession({ accessToken: 'x', user: userFixture() });
    expect(await refreshSession()).toBeNull();
    expect(useAuthStore.getState()).toMatchObject({ status: expected, accessToken: null, reason });
  });

  it('AUTH_REAUTH_REQUIRED keeps the user (and the page) and asks for the password', async () => {
    mockApi({
      'POST /auth/refresh': { status: 401, body: { error: { code: 'AUTH_REAUTH_REQUIRED' } } },
    });
    setSession({ accessToken: 'x', user: userFixture() });
    expect(await refreshSession()).toBeNull();
    expect(useAuthStore.getState()).toMatchObject({
      status: 'reauth',
      accessToken: null,
      user: { name: 'Asha Verma' },
    });
  });

  it('a 500 during refresh does not sign the user out', async () => {
    mockApi({ 'POST /auth/refresh': { status: 500, body: { error: { code: 'INTERNAL_ERROR' } } } });
    setSession({ accessToken: 'x', user: userFixture() });
    await expect(refreshSession()).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(useAuthStore.getState().status).toBe('signedIn');
  });
});

describe('sign in and out', () => {
  it('keeps the token in memory only, never in web storage or a readable cookie', async () => {
    mockApi({
      'POST /auth/login': {
        body: { accessToken: 'secret-token', expiresIn: 900, user: userFixture() },
      },
      'POST /auth/logout': { status: 204 },
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await signIn({ email: 'a@example.org', password: 'x', rememberMe: true });
    expect(useAuthStore.getState().accessToken).toBe('secret-token');
    expect(setItem.mock.calls.some(([, value]) => String(value).includes('secret-token'))).toBe(
      false,
    );
    expect(document.cookie).not.toContain('secret-token');
    await signOut();
    expect(useAuthStore.getState()).toMatchObject({
      status: 'signedOut',
      accessToken: null,
      user: null,
    });
  });

  it('clears local state even when logout fails', async () => {
    mockApi({
      'POST /auth/logout': { status: 403, body: { error: { code: 'ORIGIN_NOT_ALLOWED' } } },
    });
    setSession({ accessToken: 'x', user: userFixture() });
    await signOut().catch(() => {});
    expect(useAuthStore.getState().accessToken).toBeNull();
  });
});

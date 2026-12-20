import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_ERROR_CODES } from '@annmitra/shared';
import { User } from '../../src/modules/users/user.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { AuthToken } from '../../src/modules/auth/authToken.model.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { CLIENT_ORIGIN, PASSWORD, buildTestApp, createUser, login } from '../helpers/auth.js';

let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-rate-limits');
  await Promise.all([User.init(), Session.init(), AuthToken.init(), AuditLog.init()]);
});

afterAll(async () => {
  await stopDatabase?.();
});

beforeEach(async () => {
  await clearDatabase();
});

afterEach(() => {
  vi.useRealTimers();
});

const loginAttempt = (app, email, password, ip = '203.0.113.10') =>
  request(app).post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ email, password });

/** All keys held by a MemoryStore (both windows). */
const storeKeys = (store) => [...store.previous.keys(), ...store.current.keys()];

describe('login per-account limit', () => {
  it('blocks failed logins for an account after the limit with 429 RATE_LIMITED', async () => {
    const { app } = buildTestApp({
      env: { RATE_LIMIT_LOGIN_PER_ACCOUNT: '3', TRUST_PROXY: '1' },
    });
    await createUser({ email: 'asha@example.org' });
    for (let i = 0; i < 3; i += 1) {
      expect((await loginAttempt(app, 'asha@example.org', 'Wrong-Password-1')).status).toBe(401);
    }
    const blocked = await loginAttempt(app, 'asha@example.org', PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: { code: AUTH_ERROR_CODES.RATE_LIMITED } });
    expect(await Session.countDocuments()).toBe(0);

    // The same email with other casing counts against the same key.
    expect((await loginAttempt(app, ' ASHA@Example.org', PASSWORD)).status).toBe(429);
    // Another account from the same IP is not blocked.
    await createUser({ email: 'other@example.org' });
    expect((await loginAttempt(app, 'other@example.org', PASSWORD)).status).toBe(200);
  });

  it('successful logins are not counted', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_LOGIN_PER_ACCOUNT: '2' } });
    const user = await createUser();
    for (let i = 0; i < 5; i += 1) await login(app, { email: user.email });
  });

  it('stores only hashed keys: no email or IP in the store', async () => {
    const { app } = buildTestApp({
      env: { RATE_LIMIT_LOGIN_PER_ACCOUNT: '3', TRUST_PROXY: '1' },
    });
    await loginAttempt(app, 'secret-person@example.org', 'Wrong-Password-1');
    const { stores } = app.locals.rateLimiters ?? {};
    expect(stores).toBeDefined();
    for (const store of Object.values(stores)) {
      for (const key of storeKeys(store)) {
        expect(key).toMatch(/^[0-9a-f]{64}$/);
        expect(key).not.toContain('secret-person');
        expect(key).not.toContain('203.0.113.10');
      }
    }
    expect(storeKeys(stores.loginAccount)).toHaveLength(1);
  });
});

describe('auth per-IP limit', () => {
  it('limits credential endpoints per IP, independently of the email', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_AUTH_PER_IP: '3', TRUST_PROXY: '1' } });
    for (let i = 0; i < 3; i += 1) {
      const res = await loginAttempt(app, `u${i}@example.org`, 'Wrong-Password-1');
      expect(res.status).toBe(401);
    }
    const blocked = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({});
    expect(blocked.status).toBe(429);
    // Another IP is unaffected.
    const other = await loginAttempt(app, 'u@example.org', 'Wrong-Password-1', '198.51.100.7');
    expect(other.status).toBe(401);
  });

  it('IPv6 clients in the same /56 share a limit', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_AUTH_PER_IP: '2', TRUST_PROXY: '1' } });
    await loginAttempt(app, 'a@example.org', 'x', '2001:db8:abcd:1200::1');
    await loginAttempt(app, 'b@example.org', 'x', '2001:db8:abcd:1201::2');
    const res = await loginAttempt(app, 'c@example.org', 'x', '2001:db8:abcd:12ff::3');
    expect(res.status).toBe(429);
  });
});

describe('email-action limit (resend-verification and forgot-password)', () => {
  it('shares one count per IP and email across both endpoints', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT: '2' } });
    const email = 'asha@example.org';
    expect((await request(app).post('/api/v1/auth/forgot-password').send({ email })).status).toBe(
      202,
    );
    expect(
      (await request(app).post('/api/v1/auth/resend-verification').send({ email })).status,
    ).toBe(202);
    const blocked = await request(app).post('/api/v1/auth/forgot-password').send({ email });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe(AUTH_ERROR_CODES.RATE_LIMITED);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/forgot-password')
          .send({ email: 'someone-else@example.org' })
      ).status,
    ).toBe(202);
  });
});

describe('change-password per-user limit', () => {
  it('limits attempts per user', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_CHANGE_PASSWORD_PER_USER: '2' } });
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const attempt = () =>
      request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Origin', CLIENT_ORIGIN)
        .send({ currentPassword: 'Wrong-Password-1', newPassword: 'Brand-New-Pass-7' });
    expect((await attempt()).status).toBe(400);
    expect((await attempt()).status).toBe(400);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe(AUTH_ERROR_CODES.RATE_LIMITED);
  });
});

describe('general API per-IP limit', () => {
  it('applies to all of /api/v1, refresh included, with RateLimit headers', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_API_PER_IP: '3' } });
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).post('/api/v1/auth/refresh').set('Origin', CLIENT_ORIGIN);
      expect(res.status).toBe(401);
      expect(res.headers.ratelimit).toBeDefined();
    }
    const blocked = await request(app).get('/api/v1/auth/me');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: { code: AUTH_ERROR_CODES.RATE_LIMITED } });
  });

  it('a 429 from /api/v1 still carries the CORS headers for the allowed origin', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_API_PER_IP: '1' } });
    await request(app).get('/api/v1/auth/me').set('Origin', CLIENT_ORIGIN);
    const blocked = await request(app).get('/api/v1/auth/me').set('Origin', CLIENT_ORIGIN);
    expect(blocked.status).toBe(429);
    expect(blocked.headers['access-control-allow-origin']).toBe(CLIENT_ORIGIN);
  });

  it('/api/health returns 200 with no cookie beyond every rate limit', async () => {
    const { app } = buildTestApp({
      env: {
        RATE_LIMIT_API_PER_IP: '3',
        RATE_LIMIT_AUTH_PER_IP: '1',
        RATE_LIMIT_LOGIN_PER_ACCOUNT: '1',
        RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT: '1',
      },
    });
    const body = { email: 'a@example.org', password: 'Wrong-Password-1' };
    await request(app).post('/api/v1/auth/login').send(body);
    await request(app).post('/api/v1/auth/forgot-password').send({ email: body.email });
    await request(app).get('/api/v1/auth/me');
    expect((await request(app).post('/api/v1/auth/login').send(body)).status).toBe(429);
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(429);
    for (let i = 0; i < 10; i += 1) {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.headers.ratelimit).toBeUndefined();
    }
  });

  it('each app gets its own stores (limits do not leak between instances)', async () => {
    const first = buildTestApp({ env: { RATE_LIMIT_API_PER_IP: '1' } });
    await request(first.app).get('/api/v1/auth/me');
    expect((await request(first.app).get('/api/v1/auth/me')).status).toBe(429);
    const second = buildTestApp({ env: { RATE_LIMIT_API_PER_IP: '1' } });
    expect((await request(second.app).get('/api/v1/auth/me')).status).toBe(401);
  });
});

describe('limit boundaries (exactly N allowed, N + 1 refused) and window expiry', () => {
  const LIMIT = 3;

  /** Each case: the env variable, and a request that the limiter counts. */
  const cases = [
    [
      'RATE_LIMIT_AUTH_PER_IP',
      () => async (app) => request(app).post('/api/v1/auth/register').send({}),
    ],
    [
      'RATE_LIMIT_LOGIN_PER_ACCOUNT',
      () => async (app) =>
        request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'asha@example.org', password: 'Wrong-Password-1' }),
    ],
    [
      'RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT',
      () => async (app) =>
        request(app).post('/api/v1/auth/forgot-password').send({ email: 'asha@example.org' }),
    ],
    ['RATE_LIMIT_API_PER_IP', () => async (app) => request(app).get('/api/v1/auth/me')],
  ];

  it.each(cases)(
    '%s: requests 1..N pass the limiter and N + 1 is refused',
    async (variable, make) => {
      const { app } = buildTestApp({ env: { [variable]: String(LIMIT) } });
      const send = make();
      for (let i = 1; i <= LIMIT; i += 1) {
        const res = await send(app);
        expect(res.status, `request ${i}`).not.toBe(429);
      }
      const refused = await send(app);
      expect(refused.status).toBe(429);
      expect(refused.body).toEqual({ error: { code: AUTH_ERROR_CODES.RATE_LIMITED } });
      const retryAfter = Number(refused.headers['retry-after']);
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(15 * 60);
    },
  );

  it('RATE_LIMIT_CHANGE_PASSWORD_PER_USER: attempts 1..N pass and N + 1 is refused', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_CHANGE_PASSWORD_PER_USER: String(LIMIT) } });
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const attempt = () =>
      request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Origin', CLIENT_ORIGIN)
        .send({ currentPassword: 'Wrong-Password-1', newPassword: 'Brand-New-Pass-7' });
    for (let i = 1; i <= LIMIT; i += 1) expect((await attempt()).status).toBe(400);
    expect((await attempt()).status).toBe(429);
    // Another user is not affected.
    const other = await createUser();
    const otherToken = (await login(app, { email: other.email })).accessToken;
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${otherToken}`)
      .set('Origin', CLIENT_ORIGIN)
      .send({ currentPassword: 'Wrong-Password-1', newPassword: 'Brand-New-Pass-7' });
    expect(res.status).toBe(400);
  });

  it('a refused client is allowed again once the window has passed', async () => {
    const { app } = buildTestApp({
      env: { RATE_LIMIT_API_PER_IP: '1', RATE_LIMIT_WINDOW_MINUTES: '15' },
    });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(429);
    vi.setSystemTime(Date.now() + 15 * 60 * 1000 - 1000);
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(429);
    vi.setSystemTime(Date.now() + 2000);
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
  });

  it('the login limit counts failures only: successes between failures do not use it up', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_LOGIN_PER_ACCOUNT: '2' } });
    const user = await createUser({ email: 'asha@example.org' });
    const fail = () =>
      request(app)
        .post('/api/v1/auth/login')
        .send({ email: user.email, password: 'Wrong-Password-1' });
    expect((await fail()).status).toBe(401);
    await login(app, { email: user.email });
    await login(app, { email: user.email });
    expect((await fail()).status).toBe(401);
    expect((await fail()).status).toBe(429);
  });
});

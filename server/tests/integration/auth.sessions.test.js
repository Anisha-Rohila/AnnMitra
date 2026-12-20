import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_ERROR_CODES, REFRESH_COOKIE_NAME } from '@annmitra/shared';
import { User } from '../../src/modules/users/user.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { authorize, requireVerifiedEmail } from '../../src/middlewares/authorize.js';
import { hashToken } from '../../src/modules/auth/tokens.js';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import {
  CLIENT_ORIGIN,
  PASSWORD,
  TEST_SECRET,
  buildTestApp,
  clearsRefreshCookie,
  createUser,
  login,
  me,
  refresh,
  refreshCookieOf,
} from '../helpers/auth.js';

const DAY = 24 * 60 * 60 * 1000;
let stopDatabase;

/** Test-only fixture routes for RBAC (PHASE-1 §1: never mounted in production). */
function fixtures(router, { authenticate }) {
  router.get('/fixtures/admin-only', authenticate, authorize('admin'), (req, res) =>
    res.json({ role: req.auth.role }),
  );
  router.get(
    '/fixtures/ngo-or-volunteer',
    authenticate,
    authorize('ngo', 'volunteer'),
    (req, res) => res.json({ role: req.auth.role }),
  );
  router.get('/fixtures/verified-only', authenticate, requireVerifiedEmail, (req, res) =>
    res.json({ ok: true }),
  );
}

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-sessions');
  await Promise.all([User.init(), Session.init(), AuditLog.init()]);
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

/** Move the clock (Date only; timers stay real so Supertest and MongoDB keep working). */
function travel(ms) {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
}

describe('POST /auth/login', () => {
  it('returns an access token, the user and a refresh cookie', async () => {
    const { app } = buildTestApp();
    const user = await createUser({ email: 'asha@example.org' });
    const { res, accessToken } = await login(app, { email: ' ASHA@example.org ' });

    expect(res.body.expiresIn).toBe(900);
    expect(res.body.user).toEqual(user.toJSON());
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2b\$/);
    const claims = jwt.decode(accessToken);
    expect(claims).toMatchObject({ sub: String(user._id), role: 'donor' });
    const session = await Session.findOne().lean();
    expect(claims.sid).toBe(String(session.familyId));
    expect(session.tokenHash).toBe(hashToken(refreshCookieOf(res).value));
  });

  it('an unknown email and a wrong password return the same 401 code and body', async () => {
    const { app } = buildTestApp();
    await createUser({ email: 'asha@example.org' });
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.org', password: PASSWORD });
    const wrong = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'asha@example.org', password: 'Wrong-Password-1' });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual({ error: { code: AUTH_ERROR_CODES.INVALID_CREDENTIALS } });
    expect(wrong.body).toEqual(unknown.body);
    expect(refreshCookieOf(unknown)).toBeNull();
    expect(await Session.countDocuments()).toBe(0);
  });

  it('audits login failures (user id only when the account exists) and successes', async () => {
    const { app } = buildTestApp();
    const user = await createUser({ email: 'asha@example.org' });
    await request(app).post('/api/v1/auth/login').send({ email: 'x@example.org', password: 'p' });
    await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'asha@example.org', password: 'Wrong-Password-1' });
    await login(app, { email: 'asha@example.org' });

    const entries = await AuditLog.find().sort({ createdAt: 1 }).lean();
    expect(entries.map((e) => [e.action, e.entityId])).toEqual([
      ['auth.login_failed', 'unknown'],
      ['auth.login_failed', String(user._id)],
      ['auth.login_succeeded', String(user._id)],
    ]);
    const raw = JSON.stringify(entries);
    expect(raw).not.toMatch(/x@example\.org|asha@|Wrong-Password|Correct-Horse/);
  });

  it('a suspended account with the right password gets 403 and no session', async () => {
    const { app } = buildTestApp();
    await createUser({ email: 'asha@example.org', standing: 'suspended' });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'asha@example.org', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.ACCOUNT_SUSPENDED);
    expect(await Session.countDocuments()).toBe(0);
  });

  it('unverified users can log in (D9)', async () => {
    const { app } = buildTestApp();
    await createUser({ email: 'new@example.org', isEmailVerified: false });
    const { res } = await login(app, { email: 'new@example.org' });
    expect(res.body.user.isEmailVerified).toBe(false);
  });

  it('role escalation via login: a body role is ignored; the database role is used', async () => {
    const { app } = buildTestApp({ mountApiV1: fixtures });
    await createUser({ email: 'asha@example.org', role: 'donor' });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'asha@example.org', password: PASSWORD, role: 'admin' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('donor');
    expect(jwt.decode(res.body.accessToken).role).toBe('donor');
    const admin = await request(app)
      .get('/api/v1/fixtures/admin-only')
      .set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(admin.status).toBe(403);
  });
});

describe('refresh cookie attributes (PHASE-1 §5.1)', () => {
  it('HttpOnly, Path=/api/v1/auth, no Domain, SameSite=Lax and Secure by default', async () => {
    const { app } = buildTestApp();
    await createUser({ email: 'a@example.org' });
    const { cookie } = await login(app, { email: 'a@example.org' });
    expect(cookie.attributes.httponly).toBe(true);
    expect(cookie.attributes.path).toBe('/api/v1/auth');
    expect(cookie.attributes.domain).toBeUndefined();
    expect(cookie.attributes.samesite).toBe('Lax');
    expect(cookie.attributes.secure).toBe(true);
  });

  it('follows COOKIE_SAMESITE=strict and COOKIE_SECURE=false', async () => {
    const { app } = buildTestApp({ env: { COOKIE_SAMESITE: 'strict', COOKIE_SECURE: 'false' } });
    await createUser({ email: 'a@example.org' });
    const { cookie } = await login(app, { email: 'a@example.org' });
    expect(cookie.attributes.samesite).toBe('Strict');
    expect(cookie.attributes.secure).toBeUndefined();
  });

  it('rememberMe false (the default) sets a browser-session cookie: no Max-Age, no Expires', async () => {
    const { app } = buildTestApp();
    await createUser({ email: 'a@example.org' });
    for (const rememberMe of [undefined, false]) {
      const { cookie } = await login(app, { email: 'a@example.org', rememberMe });
      expect(cookie.attributes['max-age']).toBeUndefined();
      expect(cookie.attributes.expires).toBeUndefined();
    }
  });

  it('rememberMe true sets Max-Age = expiresAt − now (604 800 s at login) and Expires = expiresAt', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T10:00:00.000Z') });
    const { app } = buildTestApp();
    await createUser({ email: 'a@example.org' });
    const { cookie } = await login(app, { email: 'a@example.org', rememberMe: true });
    const session = await Session.findOne().lean();
    expect(Number(cookie.attributes['max-age'])).toBe(604_800);
    expect(Number(cookie.attributes['max-age'])).toBe((session.expiresAt - Date.now()) / 1000);
    expect(Date.parse(cookie.attributes.expires)).toBe(session.expiresAt.getTime());
    expect(session.persistent).toBe(true);
  });

  it('stores identical server-side limits for both choices', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T10:00:00.000Z') });
    const { app } = buildTestApp();
    await createUser({ email: 'a@example.org' });
    await login(app, { email: 'a@example.org', rememberMe: false });
    await login(app, { email: 'a@example.org', rememberMe: true });
    const [off, on] = await Session.find().sort({ persistent: 1 }).lean();
    expect(off.persistent).toBe(false);
    expect(on.persistent).toBe(true);
    expect(off.expiresAt).toEqual(on.expiresAt);
    expect(off.absoluteExpiresAt).toEqual(on.absoluteExpiresAt);
    expect(on.absoluteExpiresAt - on.expiresAt).toBe(23 * DAY);
  });
});

describe('authenticate and GET /auth/me', () => {
  it('returns the user for a valid token', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const res = await me(app, accessToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: user.toJSON() });
  });

  it.each([
    ['no Authorization header', null],
    ['a non-Bearer scheme', 'Basic abc'],
    ['a malformed token', 'Bearer not.a.jwt!'],
  ])('returns 401 AUTH_REQUIRED for %s', async (label, header) => {
    const { app } = buildTestApp();
    const req = request(app).get('/api/v1/auth/me');
    if (header) req.set('Authorization', header);
    const res = await req;
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: AUTH_ERROR_CODES.AUTH_REQUIRED } });
  });

  it('returns 401 for a bad signature, alg none, another algorithm, or expiry', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const claims = jwt.decode(accessToken);
    const payload = { sid: claims.sid, role: claims.role };
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

    const forged = {
      'bad signature': jwt.sign(payload, 'z'.repeat(40), {
        algorithm: 'HS256',
        subject: claims.sub,
        expiresIn: 900,
      }),
      'alg none': `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ ...payload, sub: claims.sub, exp: claims.exp })}.`,
      HS512: jwt.sign(payload, TEST_SECRET, {
        algorithm: 'HS512',
        subject: claims.sub,
        expiresIn: 900,
      }),
    };
    for (const token of Object.values(forged)) {
      expect((await me(app, token)).status).toBe(401);
    }

    travel(15 * 60 * 1000 + 1000);
    const expired = await me(app, accessToken);
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe(AUTH_ERROR_CODES.AUTH_REQUIRED);
  });

  it('returns 401 once the session is revoked (logout), though the JWT is still valid', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken, refreshToken } = await login(app, { email: user.email });
    expect((await me(app, accessToken)).status).toBe(200);
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', CLIENT_ORIGIN)
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
    expect((await me(app, accessToken)).status).toBe(401);
  });

  it('a user suspended after the token was issued gets 403 ACCOUNT_SUSPENDED', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    await User.updateOne({ _id: user._id }, { standing: 'suspended' });
    const res = await me(app, accessToken);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.ACCOUNT_SUSPENDED);
  });
});

describe('authorize and requireVerifiedEmail (test-only fixture routes)', () => {
  it('allows the listed roles and returns 403 FORBIDDEN for others', async () => {
    const { app } = buildTestApp({ mountApiV1: fixtures });
    for (const [role, expected] of [
      ['ngo', 200],
      ['volunteer', 200],
      ['donor', 403],
      ['partner', 403],
      ['admin', 403],
    ]) {
      const user = await createUser({
        role,
        ...(role === 'partner' ? { partnerType: 'compost' } : {}),
      });
      const { accessToken } = await login(app, { email: user.email });
      const res = await request(app)
        .get('/api/v1/fixtures/ngo-or-volunteer')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(res.status, role).toBe(expected);
      if (expected === 403) expect(res.body.error.code).toBe(AUTH_ERROR_CODES.FORBIDDEN);
    }
  });

  it('role escalation via token: a signed token claiming admin is authorised by the database role', async () => {
    const { app } = buildTestApp({ mountApiV1: fixtures });
    const user = await createUser({ role: 'donor' });
    const { accessToken } = await login(app, { email: user.email });
    const claims = jwt.decode(accessToken);
    const escalated = jwt.sign({ sid: claims.sid, role: 'admin' }, TEST_SECRET, {
      algorithm: 'HS256',
      subject: claims.sub,
      expiresIn: 900,
    });
    const res = await request(app)
      .get('/api/v1/fixtures/admin-only')
      .set('Authorization', `Bearer ${escalated}`);
    expect(res.status).toBe(403);
  });

  it('a role change applies on the next request', async () => {
    const { app } = buildTestApp({ mountApiV1: fixtures });
    const user = await createUser({ role: 'donor' });
    const { accessToken } = await login(app, { email: user.email });
    const call = () =>
      request(app).get('/api/v1/fixtures/admin-only').set('Authorization', `Bearer ${accessToken}`);
    expect((await call()).status).toBe(403);
    await User.updateOne({ _id: user._id }, { role: 'admin' });
    const after = await call();
    expect(after.status).toBe(200);
    expect(after.body.role).toBe('admin');
  });

  it('requireVerifiedEmail returns 403 EMAIL_NOT_VERIFIED for unverified users', async () => {
    const { app } = buildTestApp({ mountApiV1: fixtures });
    const unverified = await createUser({ isEmailVerified: false });
    const verified = await createUser({ isEmailVerified: true });
    const call = async (user) => {
      const { accessToken } = await login(app, { email: user.email });
      return request(app)
        .get('/api/v1/fixtures/verified-only')
        .set('Authorization', `Bearer ${accessToken}`);
    };
    const denied = await call(unverified);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED);
    expect((await call(verified)).status).toBe(200);
  });

  it('authorize refuses an empty or unknown role list at startup', () => {
    expect(() => authorize()).toThrow();
    expect(() => authorize('superuser')).toThrow();
  });
});

describe('POST /auth/refresh', () => {
  it('rotation returns a new cookie and access token; the old token then fails as reuse', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const first = await login(app, { email: user.email });

    const rotated = await refresh(app, first.refreshToken);
    expect(rotated.status).toBe(200);
    expect(rotated.body.expiresIn).toBe(900);
    expect(rotated.body.user).toEqual(user.toJSON());
    const next = refreshCookieOf(rotated);
    expect(next.value).not.toBe(first.refreshToken);
    expect((await me(app, rotated.body.accessToken)).status).toBe(200);

    const docs = await Session.find().sort({ createdAt: 1 }).lean();
    expect(docs).toHaveLength(2);
    expect(String(docs[0].familyId)).toBe(String(docs[1].familyId));
    expect(docs[0].rotatedAt).toBeInstanceOf(Date);
    expect(String(docs[0].replacedBy)).toBe(String(docs[1]._id));
  });

  it('token reuse: a rotated token returns REFRESH_REUSED and revokes every session of the user', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const other = await createUser();
    const deviceA = await login(app, { email: user.email });
    const deviceB = await login(app, { email: user.email });
    const otherUser = await login(app, { email: other.email });
    const rotated = await refresh(app, deviceA.refreshToken);
    const newA = refreshCookieOf(rotated).value;

    const reuse = await refresh(app, deviceA.refreshToken);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe(AUTH_ERROR_CODES.REFRESH_REUSED);
    expect(clearsRefreshCookie(reuse)).toBe(true);

    expect((await refresh(app, newA)).status).toBe(401);
    expect((await refresh(app, deviceB.refreshToken)).status).toBe(401);
    expect((await me(app, deviceB.accessToken)).status).toBe(401);
    expect((await me(app, rotated.body.accessToken)).status).toBe(401);
    // Another user is untouched.
    expect((await me(app, otherUser.accessToken)).status).toBe(200);

    const revoked = await Session.find({ user: user._id }).lean();
    expect(revoked.every((doc) => doc.revokedAt instanceof Date)).toBe(true);
    const audits = await AuditLog.find({ action: 'auth.refresh_reuse_detected' }).lean();
    expect(audits).toHaveLength(1);
    expect(audits[0].entity).toBe('session');
  });

  it('two concurrent refreshes with one token: one rotates, the other is treated as reuse (PHASE-1 §4)', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    const results = await Promise.all([refresh(app, refreshToken), refresh(app, refreshToken)]);
    const statuses = results.map((res) => res.status).sort();
    expect(statuses).toEqual([200, 401]);
    const loser = results.find((res) => res.status === 401);
    expect(loser.body.error.code).toBe(AUTH_ERROR_CODES.REFRESH_REUSED);
    // Strict reuse detection: every session of the user is now revoked.
    expect(await Session.countDocuments({ user: user._id, revokedAt: null })).toBe(0);
  });

  it('sliding limit: a token unused for more than 7 days returns SESSION_EXPIRED', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    travel(7 * DAY + 1000);
    const res = await refresh(app, refreshToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.SESSION_EXPIRED);
    expect(clearsRefreshCookie(res)).toBe(true);
  });

  it('absolute limit: daily refreshing stops at day 30 with AUTH_REAUTH_REQUIRED', async () => {
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: start }); // login happens exactly at `start`
    const { app } = buildTestApp();
    const user = await createUser();
    let { refreshToken } = await login(app, { email: user.email });
    for (let day = 1; day < 30; day += 1) {
      vi.useFakeTimers({ toFake: ['Date'], now: start + day * DAY });
      const res = await refresh(app, refreshToken);
      expect(res.status, `day ${day}`).toBe(200);
      refreshToken = refreshCookieOf(res).value;
    }
    vi.useFakeTimers({ toFake: ['Date'], now: start + 30 * DAY });
    const res = await refresh(app, refreshToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.AUTH_REAUTH_REQUIRED);
    expect(clearsRefreshCookie(res)).toBe(true);
  });

  it('persistent cookie: after rotation on day 25, Max-Age is 432 000 s and Expires is absoluteExpiresAt', async () => {
    const start = new Date('2026-12-01T10:00:00.000Z').getTime();
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email, rememberMe: true });
    vi.useFakeTimers({ toFake: ['Date'], now: start + 25 * DAY });
    // Refresh daily is not needed: the day-25 token must just be within its 7-day window.
    let token = refreshToken;
    for (const day of [6, 12, 18, 24]) {
      vi.useFakeTimers({ toFake: ['Date'], now: start + day * DAY });
      token = refreshCookieOf(await refresh(app, token)).value;
    }
    vi.useFakeTimers({ toFake: ['Date'], now: start + 25 * DAY });
    const res = await refresh(app, token);
    const cookie = refreshCookieOf(res);
    const session = await Session.findOne({ tokenHash: hashToken(cookie.value) }).lean();
    expect(Number(cookie.attributes['max-age'])).toBe(432_000);
    expect(Date.parse(cookie.attributes.expires)).toBe(session.absoluteExpiresAt.getTime());
  });

  it('no issued Max-Age ever exceeds expiresAt − now', async () => {
    const start = Date.now();
    const { app } = buildTestApp();
    const user = await createUser();
    let { refreshToken, cookie } = await login(app, { email: user.email, rememberMe: true });
    const check = async (value, maxAge) => {
      const doc = await Session.findOne({ tokenHash: hashToken(value) }).lean();
      expect(Number(maxAge)).toBeLessThanOrEqual(Math.floor((doc.expiresAt - Date.now()) / 1000));
    };
    await check(refreshToken, cookie.attributes['max-age']);
    for (const day of [3, 9, 15, 21, 27, 29.9]) {
      vi.useFakeTimers({ toFake: ['Date'], now: start + day * DAY });
      const res = await refresh(app, refreshToken);
      cookie = refreshCookieOf(res);
      refreshToken = cookie.value;
      await check(refreshToken, cookie.attributes['max-age']);
    }
  });

  it('a session cookie stays a session cookie after rotation', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    const cookie = refreshCookieOf(await refresh(app, refreshToken));
    expect(cookie.attributes['max-age']).toBeUndefined();
    expect(cookie.attributes.expires).toBeUndefined();
  });

  it.each([
    ['a missing cookie', null, AUTH_ERROR_CODES.REFRESH_INVALID],
    ['an unknown token', 'not-a-real-token', AUTH_ERROR_CODES.REFRESH_INVALID],
  ])('every refresh 401 clears the cookie: %s', async (label, token, code) => {
    const { app } = buildTestApp();
    const res = await refresh(app, token);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(code);
    expect(clearsRefreshCookie(res)).toBe(true);
  });

  it('a revoked (logged-out) token returns REFRESH_INVALID and clears the cookie', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', CLIENT_ORIGIN)
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
    const res = await refresh(app, refreshToken);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.REFRESH_INVALID);
    expect(clearsRefreshCookie(res)).toBe(true);
  });

  it('a user suspended after login gets 403 on refresh, and the session is revoked', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    await User.updateOne({ _id: user._id }, { standing: 'suspended' });
    const res = await refresh(app, refreshToken);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.ACCOUNT_SUSPENDED);
    expect(clearsRefreshCookie(res)).toBe(true);
    const session = await Session.findOne().lean();
    expect(session.revokedReason).toBe('account_suspended');
    await User.updateOne({ _id: user._id }, { standing: 'active' });
    expect((await refresh(app, refreshToken)).status).toBe(401);
  });
});

describe('Origin check (refresh, logout; change-password is in the passwords tests)', () => {
  it.each([
    ['refresh', '/api/v1/auth/refresh'],
    ['logout', '/api/v1/auth/logout'],
  ])('%s returns 403 for a missing or foreign Origin and changes nothing', async (label, path) => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    for (const origin of [null, 'https://evil.example.net']) {
      const req = request(app).post(path).set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
      if (origin) req.set('Origin', origin);
      const res = await req;
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(AUTH_ERROR_CODES.ORIGIN_NOT_ALLOWED);
      // Refused before the handler: the cookie is neither rotated nor cleared.
      expect(refreshCookieOf(res)).toBeNull();
    }
    expect(await Session.countDocuments({ revokedAt: null, rotatedAt: null })).toBe(1);
  });
});

describe('logout and logout-all', () => {
  const logout = (app, token) => {
    const req = request(app).post('/api/v1/auth/logout').set('Origin', CLIENT_ORIGIN);
    if (token) req.set('Cookie', `${REFRESH_COOKIE_NAME}=${token}`);
    return req;
  };

  it('logout revokes the current session, clears the cookie and is idempotent', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const a = await login(app, { email: user.email });
    const b = await login(app, { email: user.email });

    const first = await logout(app, a.refreshToken);
    expect(first.status).toBe(204);
    expect(clearsRefreshCookie(first)).toBe(true);
    expect((await me(app, a.accessToken)).status).toBe(401);
    expect((await me(app, b.accessToken)).status).toBe(200);

    for (const token of [a.refreshToken, null, 'garbage']) {
      const again = await logout(app, token);
      expect(again.status).toBe(204);
      expect(clearsRefreshCookie(again)).toBe(true);
    }
    expect((await me(app, b.accessToken)).status).toBe(200);
  });

  it('logout-all revokes every session, clears the cookie and is audited', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const a = await login(app, { email: user.email });
    const b = await login(app, { email: user.email });
    const res = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${a.accessToken}`);
    expect(res.status).toBe(204);
    expect(clearsRefreshCookie(res)).toBe(true);
    for (const device of [a, b]) {
      expect((await me(app, device.accessToken)).status).toBe(401);
      expect((await refresh(app, device.refreshToken)).status).toBe(401);
    }
    expect(await AuditLog.countDocuments({ action: 'auth.logout_all' })).toBe(1);
  });

  it('logout-all needs an access token', async () => {
    const { app } = buildTestApp();
    const res = await request(app).post('/api/v1/auth/logout-all');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.AUTH_REQUIRED);
  });
});

describe('GET and DELETE /auth/sessions (ownership)', () => {
  const list = (app, token) =>
    request(app).get('/api/v1/auth/sessions').set('Authorization', `Bearer ${token}`);
  const revoke = (app, token, id) =>
    request(app).delete(`/api/v1/auth/sessions/${id}`).set('Authorization', `Bearer ${token}`);

  it("lists only the caller's active sessions, marking the current one", async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const other = await createUser();
    const a = await login(app, { email: user.email, rememberMe: true });
    await login(app, { email: user.email });
    await login(app, { email: other.email });
    const ended = await login(app, { email: user.email });
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', CLIENT_ORIGIN)
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${ended.refreshToken}`);

    const res = await list(app, a.accessToken);
    expect(res.status).toBe(200);
    expect(res.body.sessions).toHaveLength(2);
    const families = await Session.distinct('familyId', { user: user._id });
    for (const session of res.body.sessions) {
      expect(families.map(String)).toContain(session.id);
      expect(Object.keys(session).sort()).toEqual(
        [
          'absoluteExpiresAt',
          'createdAt',
          'current',
          'expiresAt',
          'id',
          'lastUsedAt',
          'persistent',
          'userAgent',
        ].sort(),
      );
    }
    const current = res.body.sessions.filter((session) => session.current);
    expect(current).toHaveLength(1);
    expect(current[0].id).toBe(jwt.decode(a.accessToken).sid);
    expect(current[0].persistent).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/tokenHash|createdIp/);
  });

  it("deleting another user's session returns 404 and that session stays active", async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const victim = await createUser();
    const mine = await login(app, { email: user.email });
    const theirs = await login(app, { email: victim.email });
    const theirFamily = jwt.decode(theirs.accessToken).sid;

    const res = await revoke(app, mine.accessToken, theirFamily);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.SESSION_NOT_FOUND);
    expect((await me(app, theirs.accessToken)).status).toBe(200);
    expect(await AuditLog.countDocuments({ action: 'auth.session_revoked' })).toBe(0);
  });

  it.each(['000000000000000000000000', 'not-an-id', '%24ne'])(
    'an unknown or malformed id (%s) returns 404',
    async (id) => {
      const { app } = buildTestApp();
      const user = await createUser();
      const { accessToken } = await login(app, { email: user.email });
      const res = await revoke(app, accessToken, id);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(AUTH_ERROR_CODES.SESSION_NOT_FOUND);
    },
  );

  it('revoking another own session ends it; revoking the current one also clears the cookie', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const a = await login(app, { email: user.email });
    const b = await login(app, { email: user.email });

    const other = await revoke(app, a.accessToken, jwt.decode(b.accessToken).sid);
    expect(other.status).toBe(204);
    expect(refreshCookieOf(other)).toBeNull();
    expect((await me(app, b.accessToken)).status).toBe(401);
    expect((await me(app, a.accessToken)).status).toBe(200);

    const self = await revoke(app, a.accessToken, jwt.decode(a.accessToken).sid);
    expect(self.status).toBe(204);
    expect(clearsRefreshCookie(self)).toBe(true);
    expect((await me(app, a.accessToken)).status).toBe(401);

    const audits = await AuditLog.find({ action: 'auth.session_revoked' }).lean();
    expect(audits).toHaveLength(2);
    expect(audits.every((entry) => String(entry.actor) === String(user._id))).toBe(true);
  });
});

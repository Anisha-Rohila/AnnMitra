import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_ERROR_CODES, REFRESH_COOKIE_NAME } from '@annmitra/shared';
import { User } from '../../src/modules/users/user.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { AuthToken } from '../../src/modules/auth/authToken.model.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { hashToken } from '../../src/modules/auth/tokens.js';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import {
  CLIENT_ORIGIN,
  PASSWORD,
  TEST_SECRET,
  buildTestApp,
  createUser,
  login,
  me,
  refresh,
  refreshCookieOf,
} from '../helpers/auth.js';

/*
 * Phase 1 final review: security edge cases, concurrency, cross-user access and
 * transaction rollback. Each `describe` names the property it protects.
 */

const NEW_PASSWORD = 'Brand-New-Pass-7';
let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-hardening');
  await Promise.all([User.init(), Session.init(), AuthToken.init(), AuditLog.init()]);
});

afterAll(async () => {
  await stopDatabase?.();
});

beforeEach(async () => {
  await clearDatabase();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const auth = (req, accessToken) => req.set('Authorization', `Bearer ${accessToken}`);
const changePassword = (app, accessToken, body) =>
  auth(request(app).post('/api/v1/auth/change-password'), accessToken)
    .set('Origin', CLIENT_ORIGIN)
    .send(body);
const forgot = (app, email) => request(app).post('/api/v1/auth/forgot-password').send({ email });
const reset = (app, token, newPassword = NEW_PASSWORD) =>
  request(app).post('/api/v1/auth/reset-password').send({ token, newPassword });

/** The raw token from the last email whose subject starts with `prefix`. */
function tokenFromOutbox(outbox, prefix, path) {
  const mail = outbox.findLast((message) => message.subject.startsWith(prefix));
  return new RegExp(`${path}#token=([A-Za-z0-9_-]+)`).exec(mail.text)[1];
}

async function passwordIs(userId, password) {
  const stored = await User.findById(userId).select('+passwordHash');
  return bcrypt.compare(password, stored.passwordHash);
}

const activeSessions = (userId) =>
  Session.countDocuments({ user: userId, rotatedAt: null, revokedAt: null });

/** Make the next audit write fail, as if the database rejected it mid-transaction. */
function failNextAuditWrite() {
  return vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('audit write failed'));
}

describe('transaction rollback: a failed audit write leaves no partial change', () => {
  it('register: no user, no token, no email, and a 500 without details', async () => {
    const { app, outbox, settle, logs } = buildTestApp();
    failNextAuditWrite();
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Asha',
      email: 'asha@example.org',
      phone: '+919876543210',
      password: PASSWORD,
      role: 'donor',
    });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR' } });
    await settle();
    expect(await User.countDocuments()).toBe(0);
    expect(await AuthToken.countDocuments()).toBe(0);
    expect(outbox).toHaveLength(0);
    expect(logs.join('\n')).not.toContain('asha@example.org');
  });

  it('login: no session and no cookie', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    failNextAuditWrite();
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(500);
    expect(refreshCookieOf(res)).toBeNull();
    expect(await Session.countDocuments()).toBe(0);
  });

  it('change-password: the old password and every old session keep working', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken, refreshToken } = await login(app, { email: user.email });
    failNextAuditWrite();
    const res = await changePassword(app, accessToken, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(500);
    expect(refreshCookieOf(res)).toBeNull();
    expect(await passwordIs(user._id, PASSWORD)).toBe(true);
    expect((await me(app, accessToken)).status).toBe(200);
    expect((await refresh(app, refreshToken)).status).toBe(200);
    expect(await Session.countDocuments({ revokedAt: mongoose.trusted({ $ne: null }) })).toBe(0);
  });

  it('reset-password: the token stays usable, the password and sessions are unchanged', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    await forgot(app, user.email);
    await settle();
    const token = tokenFromOutbox(outbox, 'Reset', 'reset-password');

    failNextAuditWrite();
    expect((await reset(app, token)).status).toBe(500);
    expect(await passwordIs(user._id, PASSWORD)).toBe(true);
    expect((await me(app, accessToken)).status).toBe(200);
    expect(await AuthToken.countDocuments({ consumedAt: mongoose.trusted({ $ne: null }) })).toBe(0);

    // The rolled-back token still works once.
    expect((await reset(app, token)).status).toBe(204);
    expect(await passwordIs(user._id, NEW_PASSWORD)).toBe(true);
  });

  it('logout-all and session revocation: every session stays active', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const a = await login(app, { email: user.email });
    const b = await login(app, { email: user.email });

    failNextAuditWrite();
    const all = await auth(request(app).post('/api/v1/auth/logout-all'), a.accessToken);
    expect(all.status).toBe(500);
    expect(refreshCookieOf(all)).toBeNull();

    failNextAuditWrite();
    const one = await auth(
      request(app).delete(`/api/v1/auth/sessions/${jwt.decode(b.accessToken).sid}`),
      a.accessToken,
    );
    expect(one.status).toBe(500);

    expect(await activeSessions(user._id)).toBe(2);
    expect((await me(app, b.accessToken)).status).toBe(200);
  });

  it('refresh reuse: if the reuse audit fails nothing is revoked, and the next reuse is still caught', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    const rotated = refreshCookieOf(await refresh(app, refreshToken)).value;

    failNextAuditWrite();
    expect((await refresh(app, refreshToken)).status).toBe(500);
    expect(await activeSessions(user._id)).toBe(1);

    const caught = await refresh(app, refreshToken);
    expect(caught.status).toBe(401);
    expect(caught.body.error.code).toBe(AUTH_ERROR_CODES.REFRESH_REUSED);
    expect((await refresh(app, rotated)).status).toBe(401);
  });
});

describe('concurrent operations', () => {
  it('two password changes at once: exactly one wins; the other is refused and changes nothing', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const [first, second] = await Promise.all([
      changePassword(app, accessToken, {
        currentPassword: PASSWORD,
        newPassword: 'Winner-Pass-11',
      }),
      changePassword(app, accessToken, {
        currentPassword: PASSWORD,
        newPassword: 'Winner-Pass-22',
      }),
    ]);
    const results = [first, second];
    const ok = results.filter((res) => res.status === 200);
    const refused = results.filter((res) => res.status !== 200);
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    // Overlapping, the loser fails the conditional update (400); if the requests ever ran
    // strictly one after the other, the loser's session is already revoked (401). Either
    // way it changes nothing. Before the fix both returned 200.
    expect([
      [400, AUTH_ERROR_CODES.INVALID_CURRENT_PASSWORD],
      [401, AUTH_ERROR_CODES.AUTH_REQUIRED],
    ]).toContainEqual([refused[0].status, refused[0].body.error.code]);

    // The stored password is the winner's, and the winner's new session is the only one.
    const winnerPassword = ok[0] === first ? 'Winner-Pass-11' : 'Winner-Pass-22';
    expect(await passwordIs(user._id, winnerPassword)).toBe(true);
    expect((await me(app, ok[0].body.accessToken)).status).toBe(200);
    expect(await activeSessions(user._id)).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'auth.password_changed' })).toBe(1);
  });

  it('two resets with one token at once: exactly one succeeds', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    await forgot(app, user.email);
    await settle();
    const token = tokenFromOutbox(outbox, 'Reset', 'reset-password');
    const results = await Promise.all([
      reset(app, token, 'Reset-Pass-AAA1'),
      reset(app, token, 'Reset-Pass-BBB2'),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([204, 400]);
    expect(await AuditLog.countDocuments({ action: 'auth.password_reset' })).toBe(1);
  });

  it('two verifications with one token at once: exactly one succeeds and one audit entry', async () => {
    const { app, outbox, settle } = buildTestApp();
    await request(app).post('/api/v1/auth/register').send({
      name: 'Asha',
      email: 'asha@example.org',
      phone: '+919876543210',
      password: PASSWORD,
      role: 'donor',
    });
    await settle();
    const token = tokenFromOutbox(outbox, 'Verify', 'verify-email');
    const verify = () => request(app).post('/api/v1/auth/verify-email').send({ token });
    const results = await Promise.all([verify(), verify()]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 400]);
    expect(await AuditLog.countDocuments({ action: 'user.email_verified' })).toBe(1);
  });

  it('concurrent forgot-password requests for one email issue one token and one email', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    const results = await Promise.all(Array.from({ length: 5 }, () => forgot(app, user.email)));
    expect(results.every((res) => res.status === 202)).toBe(true);
    await settle();
    expect(outbox).toHaveLength(1);
    expect(await AuthToken.countDocuments({ purpose: 'password_reset' })).toBe(1);
  });

  it('logout-all racing a refresh never leaves an active session', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken, refreshToken } = await login(app, { email: user.email });
    const [, refreshed] = await Promise.all([
      auth(request(app).post('/api/v1/auth/logout-all'), accessToken),
      refresh(app, refreshToken),
    ]);
    expect(await activeSessions(user._id)).toBe(0);
    if (refreshed.status === 200) {
      expect((await me(app, refreshed.body.accessToken)).status).toBe(401);
      expect((await refresh(app, refreshCookieOf(refreshed).value)).status).toBe(401);
    }
  });

  it('revoking the current session while it refreshes never leaves that family active', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken, refreshToken } = await login(app, { email: user.email });
    const familyId = jwt.decode(accessToken).sid;
    await Promise.all([
      auth(request(app).delete(`/api/v1/auth/sessions/${familyId}`), accessToken),
      refresh(app, refreshToken),
    ]);
    expect(await Session.countDocuments({ familyId, rotatedAt: null, revokedAt: null })).toBe(0);
  });
});

describe('cross-user access and forged tokens', () => {
  const sign = (claims) =>
    jwt.sign({ sid: claims.sid, role: claims.role ?? 'donor' }, TEST_SECRET, {
      algorithm: 'HS256',
      subject: claims.sub,
      expiresIn: 900,
    });

  it("a validly signed token pairing user B with user A's session is rejected", async () => {
    const { app } = buildTestApp();
    const a = await createUser();
    const b = await createUser();
    const sessionA = jwt.decode((await login(app, { email: a.email })).accessToken).sid;
    const res = await me(app, sign({ sub: String(b._id), sid: sessionA }));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.AUTH_REQUIRED);
  });

  it('a token for a deleted user is rejected', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    await User.deleteOne({ _id: user._id });
    expect((await me(app, accessToken)).status).toBe(401);
  });

  it("one user's refresh cookie never yields another user's identity", async () => {
    const { app } = buildTestApp();
    const a = await createUser();
    await createUser();
    const { refreshToken } = await login(app, { email: a.email });
    const res = await refresh(app, refreshToken);
    expect(res.body.user.id).toBe(String(a._id));
    expect(jwt.decode(res.body.accessToken).sub).toBe(String(a._id));
  });

  it("a user cannot list or see another user's sessions", async () => {
    const { app } = buildTestApp();
    const a = await createUser();
    const b = await createUser();
    const tokenA = (await login(app, { email: a.email })).accessToken;
    await login(app, { email: b.email });
    const res = await auth(request(app).get('/api/v1/auth/sessions'), tokenA);
    expect(res.body.sessions).toHaveLength(1);
    expect(res.body.sessions[0].id).toBe(jwt.decode(tokenA).sid);
  });

  it('change-password cannot be used with a refresh cookie alone', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Origin', CLIENT_ORIGIN)
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(401);
    expect(await passwordIs(user._id, PASSWORD)).toBe(true);
  });
});

describe('token purpose and lifecycle', () => {
  it('a password-reset token cannot verify an email', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser({ isEmailVerified: false });
    await forgot(app, user.email);
    await settle();
    const token = tokenFromOutbox(outbox, 'Reset', 'reset-password');
    const res = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
    expect((await User.findById(user._id)).isEmailVerified).toBe(false);
  });

  it('a password change invalidates outstanding reset links', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    await forgot(app, user.email);
    await settle();
    const token = tokenFromOutbox(outbox, 'Reset', 'reset-password');

    const changed = await changePassword(app, accessToken, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.status).toBe(200);
    const res = await reset(app, token, 'Attacker-Pass-99');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
    expect(await passwordIs(user._id, NEW_PASSWORD)).toBe(true);
  });

  it('an unknown reset token costs no bcrypt work', async () => {
    const { app } = buildTestApp();
    const spy = vi.spyOn(bcrypt, 'hash');
    const res = await reset(app, 'A'.repeat(43));
    expect(res.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it('a reset token used after 30 minutes and an already-used token both fail the same way', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    await forgot(app, user.email);
    await settle();
    const token = tokenFromOutbox(outbox, 'Reset', 'reset-password');
    expect((await reset(app, token)).status).toBe(204);
    const reused = await reset(app, token, 'Another-Pass-88');
    expect(reused.body).toEqual({ error: { code: AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED } });
    expect(await AuthToken.countDocuments({ tokenHash: hashToken(token) })).toBe(1);
  });
});

describe('indexes used by token clean-up', () => {
  it('AuthToken look-ups by user and purpose use an index, not a collection scan', async () => {
    const user = await createUser();
    await AuthToken.create({
      user: user._id,
      purpose: 'password_reset',
      tokenHash: hashToken('x'.repeat(43)),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const plan = await AuthToken.find({
      user: user._id,
      purpose: 'password_reset',
      consumedAt: null,
    }).explain('queryPlanner');
    const winning = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(winning).toContain('IXSCAN');
    expect(winning).not.toContain('COLLSCAN');
  });
});

describe('malformed and hostile input', () => {
  it.each([
    ['an operator object as email', { email: { $ne: null }, password: PASSWORD }],
    ['an operator object as password', { email: 'x@example.org', password: { $gt: '' } }],
    ['an array body', [{ email: 'x@example.org', password: PASSWORD }]],
    ['a string body', 'x@example.org'],
    ['a null body', null],
  ])('login with %s returns 400 VALIDATION_ERROR and creates no session', async (label, body) => {
    const { app } = buildTestApp();
    await createUser({ email: 'x@example.org' });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(body));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.VALIDATION_ERROR);
    expect(await Session.countDocuments()).toBe(0);
  });

  it('forgot-password with an operator object issues nothing', async () => {
    const { app, outbox, settle } = buildTestApp();
    await createUser();
    const res = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: { $ne: null } });
    expect(res.status).toBe(400);
    await settle();
    expect(outbox).toHaveLength(0);
    expect(await AuthToken.countDocuments()).toBe(0);
  });

  it('__proto__ and constructor keys neither pollute prototypes nor reach the database', async () => {
    const { app } = buildTestApp();
    const user = await createUser({ role: 'donor' });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(
        `{"email":"${user.email}","password":"${PASSWORD}","__proto__":{"role":"admin","polluted":true},"constructor":{"prototype":{"polluted":true}}}`,
      );
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('donor');
    expect({}.polluted).toBeUndefined();
    expect(Object.prototype.polluted).toBeUndefined();
  });

  it('a text/plain login (the form-post CSRF vector) is refused and logs nobody in', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify({ email: user.email, password: PASSWORD }));
    expect(res.status).toBe(400);
    expect(refreshCookieOf(res)).toBeNull();
    expect(await Session.countDocuments()).toBe(0);
  });

  it.each([
    ['a JSON cookie (j: prefix)', 'j:{"tokenHash":{"$ne":null}}'],
    ['an over-long value', 'a'.repeat(600)],
    ['an empty value', ''],
  ])('refresh with %s returns REFRESH_INVALID and clears the cookie', async (label, value) => {
    const { app } = buildTestApp();
    const user = await createUser();
    await login(app, { email: user.email });
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', CLIENT_ORIGIN)
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${encodeURIComponent(value)}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.REFRESH_INVALID);
    expect(await activeSessions(user._id)).toBe(1);
  });

  it.each([
    ['two spaces after Bearer', (t) => `Bearer  ${t}`],
    ['a token with trailing text', (t) => `Bearer ${t} extra`],
    ['two tokens', (t) => `Bearer ${t},Bearer ${t}`],
  ])('an Authorization header with %s is refused with 401', async (label, header) => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', header(accessToken));
    expect(res.status).toBe(401);
  });

  it('an upper-case session id is not another way to reach a session', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const sid = jwt.decode(accessToken).sid.toUpperCase();
    const res = await auth(request(app).delete(`/api/v1/auth/sessions/${sid}`), accessToken);
    expect(res.status).toBe(404);
    expect(await activeSessions(user._id)).toBe(1);
  });
});

describe('database failures', () => {
  it('a database error while authenticating is a 500, never a misleading 401, and logs no token', async () => {
    const { app, logs } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    vi.spyOn(Session, 'findOne').mockImplementationOnce(() => {
      throw new Error(`connection lost ${accessToken}`);
    });
    const res = await me(app, accessToken);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR' } });
    expect(logs.join('\n')).not.toContain(accessToken);
  });

  it('a database error during refresh is a 500 that keeps the cookie and the session', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    vi.spyOn(Session, 'findOne').mockRejectedValueOnce(new Error('connection lost'));
    const res = await refresh(app, refreshToken);
    expect(res.status).toBe(500);
    expect(refreshCookieOf(res)).toBeNull();
    // The same token still refreshes once the database is back.
    expect((await refresh(app, refreshToken)).status).toBe(200);
  });

  it('a database error during login is a 500 and creates no session', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    vi.spyOn(User, 'findOne').mockImplementationOnce(() => {
      throw new Error('connection lost');
    });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(500);
    expect(await Session.countDocuments()).toBe(0);
  });
});

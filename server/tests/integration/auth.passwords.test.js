import bcrypt from 'bcrypt';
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
  buildTestApp,
  createUser,
  login,
  me,
  refresh,
  refreshCookieOf,
} from '../helpers/auth.js';

const NEW_PASSWORD = 'Brand-New-Pass-7';
let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-passwords');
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

const changePassword = (app, accessToken, body, origin = CLIENT_ORIGIN) => {
  const req = request(app)
    .post('/api/v1/auth/change-password')
    .set('Authorization', `Bearer ${accessToken}`);
  if (origin) req.set('Origin', origin);
  return req.send(body);
};

/** The raw token from the last password-reset email in the outbox. */
function resetTokenFrom(outbox) {
  const mail = outbox.findLast((message) => message.subject.startsWith('Reset'));
  const match = /reset-password#token=([A-Za-z0-9_-]+)/.exec(mail.text);
  return match[1];
}

describe('POST /auth/change-password (ADR-0013 §3)', () => {
  it('changes the password, revokes every session and keeps only a new session for this device', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser({ email: 'asha@example.org' });
    const current = await login(app, { email: user.email, rememberMe: true });
    const other = await login(app, { email: user.email });

    const res = await changePassword(app, current.accessToken, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['accessToken', 'expiresIn']);
    expect(res.body.expiresIn).toBe(900);

    // Old tokens of both devices are dead, including this device's old family.
    for (const device of [current, other]) {
      expect((await me(app, device.accessToken)).status).toBe(401);
      expect((await refresh(app, device.refreshToken)).status).toBe(401);
    }
    // The new family works and keeps "Remember me".
    const cookie = refreshCookieOf(res);
    expect(Number(cookie.attributes['max-age'])).toBeGreaterThan(0);
    expect((await me(app, res.body.accessToken)).status).toBe(200);
    expect(jwt.decode(res.body.accessToken).sid).not.toBe(jwt.decode(current.accessToken).sid);
    const newFamily = await Session.findOne({
      tokenHash: hashToken(cookie.value),
    }).lean();
    expect(newFamily.persistent).toBe(true);
    expect(newFamily.absoluteExpiresAt - newFamily.createdAt).toBeGreaterThanOrEqual(
      30 * 24 * 60 * 60 * 1000 - 5000,
    );
    expect(newFamily.absoluteExpiresAt - newFamily.createdAt).toBeLessThanOrEqual(
      30 * 24 * 60 * 60 * 1000 + 5000,
    );
    expect((await refresh(app, cookie.value)).status).toBe(200);

    const stored = await User.findById(user._id).select('+passwordHash');
    expect(await bcrypt.compare(NEW_PASSWORD, stored.passwordHash)).toBe(true);
    expect(stored.passwordChangedAt).toBeInstanceOf(Date);
    const reasons = await Session.distinct('revokedReason', { user: user._id });
    expect(reasons).toContain('password_changed');
    expect(await AuditLog.countDocuments({ action: 'auth.password_changed' })).toBe(1);

    await settle();
    const notice = outbox.find((mail) => mail.subject.includes('password was changed'));
    expect(notice.to).toBe('asha@example.org');
    expect(notice.text).not.toMatch(/token|https?:/i);

    // The old password no longer logs in; the new one does.
    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(oldLogin.status).toBe(401);
    await login(app, { email: user.email, password: NEW_PASSWORD });
  });

  it('a session-cookie device gets a session cookie back', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const res = await changePassword(app, accessToken, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    const cookie = refreshCookieOf(res);
    expect(cookie.attributes['max-age']).toBeUndefined();
    expect(cookie.attributes.expires).toBeUndefined();
  });

  it('a wrong current password returns INVALID_CURRENT_PASSWORD and changes nothing', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken, refreshToken } = await login(app, { email: user.email });
    const before = (await User.findById(user._id).select('+passwordHash')).passwordHash;

    const res = await changePassword(app, accessToken, {
      currentPassword: 'Not-The-Password-1',
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { code: AUTH_ERROR_CODES.INVALID_CURRENT_PASSWORD } });
    expect(refreshCookieOf(res)).toBeNull();
    expect((await User.findById(user._id).select('+passwordHash')).passwordHash).toBe(before);
    expect((await me(app, accessToken)).status).toBe(200);
    expect((await refresh(app, refreshToken)).status).toBe(200);
    expect(await AuditLog.countDocuments({ action: 'auth.password_changed' })).toBe(0);
  });

  it('the same new password returns the top-level PASSWORD_UNCHANGED code', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const res = await changePassword(app, accessToken, {
      currentPassword: PASSWORD,
      newPassword: PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { code: 'PASSWORD_UNCHANGED' } });
  });

  it('PASSWORD_UNCHANGED is decided by validation, before the current password is checked', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const res = await changePassword(app, accessToken, {
      currentPassword: 'Not-The-Password-1',
      newPassword: 'Not-The-Password-1',
    });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { code: AUTH_ERROR_CODES.PASSWORD_UNCHANGED } });
    expect(refreshCookieOf(res)).toBeNull();
    const stored = await User.findById(user._id).select('+passwordHash');
    expect(await bcrypt.compare(PASSWORD, stored.passwordHash)).toBe(true);
    expect((await me(app, accessToken)).status).toBe(200);
    expect(await AuditLog.countDocuments({ action: 'auth.password_changed' })).toBe(0);
  });

  it('other validation problems still return VALIDATION_ERROR with details', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const res = await changePassword(app, accessToken, {
      currentPassword: PASSWORD,
      newPassword: 'short',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.VALIDATION_ERROR);
    expect(res.body.error.details[0].path).toBe('newPassword');
  });

  it('requires an access token and an allowed Origin', async () => {
    const { app } = buildTestApp();
    const user = await createUser();
    const { accessToken } = await login(app, { email: user.email });
    const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };

    const anonymous = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Origin', CLIENT_ORIGIN)
      .send(body);
    expect(anonymous.status).toBe(401);

    for (const origin of [null, 'https://evil.example.net']) {
      const res = await changePassword(app, accessToken, body, origin);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(AUTH_ERROR_CODES.ORIGIN_NOT_ALLOWED);
    }
    const stored = await User.findById(user._id).select('+passwordHash');
    expect(await bcrypt.compare(PASSWORD, stored.passwordHash)).toBe(true);
  });
});

describe('POST /auth/forgot-password and /auth/reset-password', () => {
  const forgot = (app, email) => request(app).post('/api/v1/auth/forgot-password').send({ email });
  const reset = (app, token, newPassword = NEW_PASSWORD) =>
    request(app).post('/api/v1/auth/reset-password').send({ token, newPassword });

  it('forgot-password returns the same 202 for known and unknown emails', async () => {
    const { app, outbox, settle } = buildTestApp();
    await createUser({ email: 'asha@example.org' });
    const known = await forgot(app, 'ASHA@example.org');
    const unknown = await forgot(app, 'nobody@example.org');
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    expect(known.text).toBe(unknown.text);
    await settle();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('asha@example.org');
    expect(outbox[0].text).toContain('https://annmitra.example.org/reset-password#token=');
    expect(await AuthToken.countDocuments({ purpose: 'password_reset' })).toBe(1);
  });

  it('existing, unknown, unverified, suspended and cooldown-suppressed emails all get the identical 202', async () => {
    const { app } = buildTestApp();
    await createUser({ email: 'known@example.org' });
    await createUser({ email: 'unverified@example.org', isEmailVerified: false });
    await createUser({ email: 'suspended@example.org', standing: 'suspended' });
    const responses = [];
    for (const email of [
      'known@example.org',
      'nobody@example.org',
      'unverified@example.org',
      'suspended@example.org',
      'known@example.org', // within the cooldown: suppressed
    ]) {
      responses.push(await forgot(app, email));
    }
    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.text).toBe('');
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    // Only the first request for each existing account issued a token.
    expect(await AuthToken.countDocuments({ purpose: 'password_reset' })).toBe(3);
  });

  it('stores only the token hash, valid for 30 minutes', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    const before = Date.now();
    await forgot(app, user.email);
    await settle();
    const token = resetTokenFrom(outbox);
    const stored = await AuthToken.findOne().lean();
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored.expiresAt.getTime() - before).toBeGreaterThanOrEqual(30 * 60 * 1000 - 5000);
    expect(stored.expiresAt.getTime() - before).toBeLessThanOrEqual(30 * 60 * 1000 + 5000);
  });

  it('a repeat within the cooldown sends nothing and the first link keeps working', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    await forgot(app, user.email);
    await settle();
    const firstToken = resetTokenFrom(outbox);
    const again = await forgot(app, user.email);
    expect(again.status).toBe(202);
    await settle();
    expect(outbox).toHaveLength(1);
    expect((await reset(app, firstToken)).status).toBe(204);
  });

  it('reset sets the password, revokes every session, audits, and the token is single-use', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    const a = await login(app, { email: user.email });
    const b = await login(app, { email: user.email, rememberMe: true });
    await forgot(app, user.email);
    await settle();
    const token = resetTokenFrom(outbox);

    const res = await reset(app, token);
    expect(res.status).toBe(204);
    for (const device of [a, b]) {
      expect((await me(app, device.accessToken)).status).toBe(401);
      expect((await refresh(app, device.refreshToken)).status).toBe(401);
    }
    const stored = await User.findById(user._id).select('+passwordHash');
    expect(await bcrypt.compare(NEW_PASSWORD, stored.passwordHash)).toBe(true);
    expect(stored.passwordChangedAt).toBeInstanceOf(Date);
    expect(await Session.distinct('revokedReason', { user: user._id })).toEqual(['password_reset']);
    expect(await AuditLog.countDocuments({ action: 'auth.password_reset' })).toBe(1);

    const replay = await reset(app, token, 'Another-Pass-88');
    expect(replay.status).toBe(400);
    expect(replay.body).toEqual({ error: { code: AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED } });
    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(oldLogin.status).toBe(401);
    await login(app, { email: user.email, password: NEW_PASSWORD });
  });

  it('an expired token is rejected and changes nothing', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    await forgot(app, user.email);
    await settle();
    const token = resetTokenFrom(outbox);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 30 * 60 * 1000 + 1000 });
    const res = await reset(app, token);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
    const stored = await User.findById(user._id).select('+passwordHash');
    expect(await bcrypt.compare(PASSWORD, stored.passwordHash)).toBe(true);
  });

  it('unknown, malformed and verification tokens are rejected', async () => {
    const { app } = buildTestApp();
    const user = await createUser({ isEmailVerified: false });
    await AuthToken.create({
      user: user._id,
      purpose: 'email_verification',
      tokenHash: hashToken('verification-token-value-that-is-long-enough-x'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    for (const token of ['A'.repeat(43), 'verification-token-value-that-is-long-enough-x']) {
      const res = await reset(app, token);
      expect(res.status, token).toBe(400);
    }
    const malformed = await reset(app, 'x');
    expect(malformed.status).toBe(400);
  });

  it('a new forgot-password after the cooldown invalidates the earlier token', async () => {
    const { app, outbox, settle } = buildTestApp({ env: { RATE_LIMIT_WINDOW_MINUTES: '1' } });
    const user = await createUser();
    await forgot(app, user.email);
    await settle();
    const first = resetTokenFrom(outbox);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    await forgot(app, user.email);
    await settle();
    const second = resetTokenFrom(outbox);
    expect(second).not.toBe(first);
    expect((await reset(app, first)).status).toBe(400);
    expect((await reset(app, second)).status).toBe(204);
  });

  it('the reset email and its logs never expose the token to logs', async () => {
    const { app, outbox, settle, logs } = buildTestApp();
    const user = await createUser();
    await forgot(app, user.email);
    await settle();
    const token = resetTokenFrom(outbox);
    await reset(app, token);
    expect(logs.join('\n')).not.toContain(token);
    expect(logs.join('\n')).not.toContain(NEW_PASSWORD);
  });

  it('a refresh cookie from before a reset cannot be used', async () => {
    const { app, outbox, settle } = buildTestApp();
    const user = await createUser();
    const { refreshToken } = await login(app, { email: user.email });
    await forgot(app, user.email);
    await settle();
    await reset(app, resetTokenFrom(outbox));
    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', CLIENT_ORIGIN)
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.REFRESH_INVALID);
  });
});

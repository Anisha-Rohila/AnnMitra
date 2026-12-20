import { existsSync, readdirSync } from 'node:fs';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTH_ERROR_CODES,
  AUTH_TOKEN_PURPOSE,
  EMAIL_VERIFICATION_TTL_MS,
  VALIDATION_CODES,
} from '@annmitra/shared';
import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { DEFAULT_DEV_MAIL_DIR, createMemoryMailer } from '../../src/config/mailer.js';
import { User } from '../../src/modules/users/user.model.js';
import { AuthToken } from '../../src/modules/auth/authToken.model.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { createBackgroundSender } from '../../src/modules/auth/backgroundSend.js';
import { createEmailCooldown } from '../../src/modules/auth/emailCooldown.js';
import { hashToken } from '../../src/modules/auth/tokens.js';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { captureLogger } from '../helpers/logs.js';

const PASSWORD = 'Correct-Horse-9!';
const WINDOW_MS = 15 * 60 * 1000;
const config = parseEnv({
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/unused',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  APP_BASE_URL: 'https://annmitra.example.org',
  BCRYPT_ROUNDS: '4',
});

/** Every log line and every raw token seen in this file, checked at the end. */
const allLogs = [];
const issuedTokens = [];

let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-registration');
  await Promise.all([User.init(), AuthToken.init(), AuditLog.init()]);
});

afterAll(async () => {
  await stopDatabase?.();
});

beforeEach(async () => {
  await clearDatabase();
});

/**
 * A fresh app with an in-memory outbox. `send` can replace the mailer's send function.
 * @param {{ cooldown?: object, send?: Function }} [options]
 */
function build({ cooldown, send } = {}) {
  const { logger, lines } = captureLogger();
  const mailer = createMemoryMailer();
  if (send) mailer.send = send;
  const emailSender = createBackgroundSender({ mailer, logger });
  const app = createApp({
    config,
    logger,
    emailSender,
    emailCooldown: cooldown ?? createEmailCooldown({ windowMs: WINDOW_MS }),
  });
  return {
    app,
    outbox: mailer.outbox,
    lines,
    /** Wait for background emails, then record logs for the final leak check. */
    async settle() {
      await emailSender.drain(2000);
      allLogs.push(...lines);
    },
  };
}

function registration(overrides = {}) {
  return {
    name: 'Asha Kaur',
    email: 'asha@example.org',
    phone: '+91 98765 43210',
    password: PASSWORD,
    role: 'donor',
    ...overrides,
  };
}

/** The raw token from a verification email. */
function tokenFrom(message) {
  const match = /#token=([A-Za-z0-9_-]+)/.exec(message.text);
  expect(match).not.toBeNull();
  issuedTokens.push(match[1]);
  return match[1];
}

const register = (app, body) => request(app).post('/api/v1/auth/register').send(body);
const verify = (app, token) => request(app).post('/api/v1/auth/verify-email').send({ token });
const resend = (app, email) =>
  request(app).post('/api/v1/auth/resend-verification').send({ email });

const NEUTRAL = { status: 'verification_sent' };

describe('POST /api/v1/auth/register', () => {
  it('a new email returns 202 and sends a verification email with a working token', async () => {
    const ctx = build();
    const res = await register(ctx.app, registration({ email: '  Asha@Example.ORG ' }));
    await ctx.settle();

    expect(res.status).toBe(202);
    expect(res.body).toEqual(NEUTRAL);
    expect(JSON.stringify(res.body)).not.toMatch(/\$2b\$|asha/i);

    const user = await User.findOne({ email: 'asha@example.org' }).select('+passwordHash');
    expect(user).toMatchObject({
      name: 'Asha Kaur',
      phone: '+919876543210',
      role: 'donor',
      language: 'en',
      isEmailVerified: false,
      standing: 'active',
    });
    expect(user.passwordHash).toMatch(/^\$2b\$04\$/);
    expect(await bcrypt.compare(PASSWORD, user.passwordHash)).toBe(true);
    expect(user.passwordChangedAt).toBeInstanceOf(Date);
    expect(Math.abs(user.passwordChangedAt - user.createdAt)).toBeLessThan(5000);

    expect(ctx.outbox).toHaveLength(1);
    expect(ctx.outbox[0].to).toBe('asha@example.org');
    expect(ctx.outbox[0].subject).toBe('Verify your AnnMitra email address');
    const token = tokenFrom(ctx.outbox[0]);
    expect(ctx.outbox[0].text).toContain(
      `https://annmitra.example.org/verify-email#token=${token}`,
    );

    const stored = await AuthToken.find().lean();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      purpose: AUTH_TOKEN_PURPOSE.EMAIL_VERIFICATION,
      tokenHash: hashToken(token),
    });
    expect(stored[0].user.equals(user._id)).toBe(true);
    const ttl = stored[0].expiresAt - Date.now();
    expect(ttl).toBeGreaterThan(EMAIL_VERIFICATION_TTL_MS - 60_000);
    expect(ttl).toBeLessThanOrEqual(EMAIL_VERIFICATION_TTL_MS);
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('writes exactly one user.registered audit entry without secrets or the email', async () => {
    const ctx = build();
    await register(ctx.app, registration({ role: 'partner', partnerType: 'compost' }));
    await ctx.settle();

    const entries = await AuditLog.find().lean();
    expect(entries).toHaveLength(1);
    const user = await User.findOne();
    expect(entries[0]).toMatchObject({
      action: 'user.registered',
      entity: 'user',
      entityId: String(user._id),
      after: { role: 'partner', partnerType: 'compost', language: 'en' },
    });
    expect(entries[0].actor.equals(user._id)).toBe(true);
    expect(entries[0].ip).toMatch(/127\.0\.0\.1|::1/);
    const raw = JSON.stringify(entries);
    expect(raw).not.toContain(PASSWORD);
    expect(raw).not.toMatch(/\$2b\$|asha@example\.org|tokenHash/);
  });

  it('a duplicate email returns the identical 202, sends a notice, and creates nothing', async () => {
    const ctx = build();
    const first = await register(ctx.app, registration());
    const second = await register(
      ctx.app,
      registration({ email: 'ASHA@example.org', name: 'Someone Else', password: 'Other-Pass-1' }),
    );
    await ctx.settle();

    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);
    expect(Object.keys(second.headers).sort()).toEqual(Object.keys(first.headers).sort());

    expect(await User.countDocuments()).toBe(1);
    expect((await User.findOne()).name).toBe('Asha Kaur');
    expect(await AuthToken.countDocuments()).toBe(1);
    expect(await AuditLog.countDocuments()).toBe(1);

    expect(ctx.outbox).toHaveLength(2);
    const notice = ctx.outbox[1];
    expect(notice.to).toBe('asha@example.org');
    expect(notice.subject).toBe('Someone tried to register with your email address');
    expect(`${notice.text}${notice.html}`).not.toMatch(/token|https?:/i);
  });

  it('hashes the password with bcrypt for a new and for a duplicate email', async () => {
    const ctx = build();
    const spy = vi.spyOn(bcrypt, 'hash');
    try {
      await register(ctx.app, registration());
      await register(ctx.app, registration());
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenNthCalledWith(1, PASSWORD, 4);
      expect(spy).toHaveBeenNthCalledWith(2, PASSWORD, 4);
    } finally {
      spy.mockRestore();
      await ctx.settle();
    }
  });

  it('concurrent registrations of one new email create one user and send one notice', async () => {
    const ctx = build();
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => register(ctx.app, registration())),
    );
    await ctx.settle();

    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual(NEUTRAL);
    }
    expect(await User.countDocuments()).toBe(1);
    expect(await AuthToken.countDocuments()).toBe(1);
    expect(await AuditLog.countDocuments()).toBe(1);
    const subjects = ctx.outbox.map((message) => message.subject);
    expect(subjects.filter((s) => s.startsWith('Verify'))).toHaveLength(1);
    expect(subjects.filter((s) => s.startsWith('Someone'))).toHaveLength(1);
  });

  it('repeated duplicates send one notice per cooldown window', async () => {
    let now = Date.now();
    const ctx = build({ cooldown: createEmailCooldown({ windowMs: WINDOW_MS, now: () => now }) });
    await register(ctx.app, registration());
    for (let i = 0; i < 4; i += 1) {
      const res = await register(ctx.app, registration());
      expect(res.status).toBe(202);
      expect(res.body).toEqual(NEUTRAL);
    }
    await ctx.settle();
    expect(ctx.outbox.filter((m) => m.subject.startsWith('Someone'))).toHaveLength(1);

    now += WINDOW_MS;
    await register(ctx.app, registration());
    await ctx.settle();
    expect(ctx.outbox.filter((m) => m.subject.startsWith('Someone'))).toHaveLength(2);
  });

  it('role admin returns 400 (admin self-signup) and creates nothing', async () => {
    const ctx = build();
    const res = await register(ctx.app, registration({ role: 'admin' }));
    await ctx.settle();
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: AUTH_ERROR_CODES.VALIDATION_ERROR,
      details: [{ path: 'role', code: VALIDATION_CODES.ROLE_INVALID }],
    });
    expect(await User.countDocuments()).toBe(0);
    expect(ctx.outbox).toHaveLength(0);
  });

  it('ignores injected isEmailVerified, standing and passwordHash', async () => {
    const ctx = build();
    const res = await register(
      ctx.app,
      registration({ isEmailVerified: true, standing: 'suspended', passwordHash: 'x' }),
    );
    await ctx.settle();
    expect(res.status).toBe(202);
    const user = await User.findOne().select('+passwordHash');
    expect(user.isEmailVerified).toBe(false);
    expect(user.standing).toBe('active');
    expect(user.passwordHash).toMatch(/^\$2b\$/);
  });

  it('a partner without partnerType returns 400', async () => {
    const ctx = build();
    const res = await register(ctx.app, registration({ role: 'partner' }));
    await ctx.settle();
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: 'partnerType', code: VALIDATION_CODES.PARTNER_TYPE_REQUIRED },
    ]);
  });

  it('a failing mailer still returns 202 and logs no personal data or secret', async () => {
    const ctx = build({
      send: async () => {
        throw Object.assign(new Error('550 asha@example.org rejected'), { code: 'EENVELOPE' });
      },
    });
    const res = await register(ctx.app, registration());
    await ctx.settle();

    expect(res.status).toBe(202);
    expect(await User.countDocuments()).toBe(1);
    const failures = ctx.lines.map((line) => JSON.parse(line));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      event: 'email_send_failed',
      kind: 'verification',
      err: { code: 'EENVELOPE' },
    });
    expect(ctx.lines.join('\n')).not.toMatch(/asha|example\.org|token|rejected/i);
  });
});

describe('POST /api/v1/auth/verify-email', () => {
  async function registeredToken(ctx, overrides) {
    await register(ctx.app, registration(overrides));
    await ctx.settle();
    return tokenFrom(ctx.outbox.at(-1));
  }

  it('verifies once, audits once, and rejects reuse with 400', async () => {
    const ctx = build();
    const token = await registeredToken(ctx);

    const res = await verify(ctx.app, token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'verified' });
    expect((await User.findOne()).isEmailVerified).toBe(true);
    expect((await AuthToken.findOne()).consumedAt).toBeInstanceOf(Date);

    const audits = await AuditLog.find({ action: 'user.email_verified' }).lean();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      before: { isEmailVerified: false },
      after: { isEmailVerified: true },
    });
    expect(JSON.stringify(audits)).not.toContain(token);

    const reuse = await verify(ctx.app, token);
    expect(reuse.status).toBe(400);
    expect(reuse.body).toEqual({ error: { code: AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED } });
    expect(await AuditLog.countDocuments({ action: 'user.email_verified' })).toBe(1);
    await ctx.settle();
  });

  it('rejects an expired token with 400 (time moved past 24 hours)', async () => {
    const ctx = build();
    const token = await registeredToken(ctx);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + EMAIL_VERIFICATION_TTL_MS + 1000);
      const res = await verify(ctx.app, token);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
    } finally {
      vi.useRealTimers();
    }
    expect((await User.findOne()).isEmailVerified).toBe(false);
    expect((await AuthToken.findOne()).consumedAt).toBeUndefined();
    await ctx.settle();
  });

  it('rejects a token issued for another purpose (password reset) with 400', async () => {
    const ctx = build();
    await register(ctx.app, registration());
    const user = await User.findOne();
    const resetToken = 'reset-token-for-the-same-user-0123456789ab';
    await AuthToken.create({
      user: user._id,
      purpose: AUTH_TOKEN_PURPOSE.PASSWORD_RESET,
      tokenHash: hashToken(resetToken),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const res = await verify(ctx.app, resetToken);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.TOKEN_INVALID_OR_EXPIRED);
    expect((await User.findOne()).isEmailVerified).toBe(false);
    await ctx.settle();
  });

  it.each([
    ['an unknown token', 'no-such-token'],
    ['an operator object', { $ne: null }],
  ])('rejects %s', async (label, token) => {
    const ctx = build();
    await registeredToken(ctx);
    const res = await verify(ctx.app, token);
    expect(res.status).toBe(400);
    expect((await User.findOne()).isEmailVerified).toBe(false);
    await ctx.settle();
  });

  it('returns 400 VALIDATION_ERROR when the token is missing', async () => {
    const ctx = build();
    const res = await request(ctx.app).post('/api/v1/auth/verify-email').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.VALIDATION_ERROR);
  });
});

describe('POST /api/v1/auth/resend-verification', () => {
  it('answers the same 202 for unknown, verified and unverified emails; only unverified get mail', async () => {
    const ctx = build();
    await register(ctx.app, registration({ email: 'unverified@example.org' }));
    await register(ctx.app, registration({ email: 'verified@example.org' }));
    await ctx.settle();
    await verify(ctx.app, tokenFrom(ctx.outbox[1]));
    ctx.outbox.length = 0;

    const responses = [];
    for (const email of ['nobody@example.org', 'verified@example.org', 'unverified@example.org']) {
      responses.push(await resend(ctx.app, email));
    }
    await ctx.settle();

    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual(NEUTRAL);
    }
    expect(ctx.outbox.map((m) => m.to)).toEqual(['unverified@example.org']);
  });

  it('an allowed resend invalidates the earlier token and the new one works', async () => {
    const ctx = build();
    await register(ctx.app, registration());
    await ctx.settle();
    const oldToken = tokenFrom(ctx.outbox[0]);

    await resend(ctx.app, 'asha@example.org');
    await ctx.settle();
    const newToken = tokenFrom(ctx.outbox[1]);
    expect(newToken).not.toBe(oldToken);
    expect(await AuthToken.countDocuments()).toBe(1);

    expect((await verify(ctx.app, oldToken)).status).toBe(400);
    expect((await verify(ctx.app, newToken)).status).toBe(200);
  });

  it('a suppressed resend issues no token, sends nothing, and the earlier token still works', async () => {
    const ctx = build();
    await register(ctx.app, registration());
    await resend(ctx.app, 'asha@example.org'); // allowed: uses this window's resend
    await ctx.settle();
    const currentToken = tokenFrom(ctx.outbox[1]);
    const before = await AuthToken.find().lean();

    const res = await resend(ctx.app, 'asha@example.org'); // suppressed by the cooldown
    await ctx.settle();

    expect(res.status).toBe(202);
    expect(res.body).toEqual(NEUTRAL);
    expect(ctx.outbox).toHaveLength(2);
    expect(await AuthToken.find().lean()).toEqual(before);
    expect((await verify(ctx.app, currentToken)).status).toBe(200);
  });

  it('a full cooldown store suppresses the email (fail closed) and keeps the 202', async () => {
    const cooldown = createEmailCooldown({ windowMs: WINDOW_MS, maxKeys: 1 });
    const ctx = build({ cooldown });
    await register(ctx.app, registration());
    await ctx.settle();
    const token = tokenFrom(ctx.outbox[0]);
    cooldown.tryReserve('duplicate_notice', 'someone-else@example.org'); // fills the store

    const res = await resend(ctx.app, 'asha@example.org');
    await ctx.settle();

    expect(res.status).toBe(202);
    expect(res.body).toEqual(NEUTRAL);
    expect(ctx.outbox).toHaveLength(1);
    expect(await AuthToken.countDocuments()).toBe(1);
    expect((await verify(ctx.app, token)).status).toBe(200);
  });
});

describe('createApp defaults (decision B4)', () => {
  it('createApp() without arguments uses an in-memory outbox and never writes .dev-mail', async () => {
    const filesBefore = existsSync(DEFAULT_DEV_MAIL_DIR) ? readdirSync(DEFAULT_DEV_MAIL_DIR) : null;
    const res = await register(createApp(), registration());
    expect(res.status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const filesAfter = existsSync(DEFAULT_DEV_MAIL_DIR) ? readdirSync(DEFAULT_DEV_MAIL_DIR) : null;
    expect(filesAfter).toEqual(filesBefore);
  });

  it('refuses a production config without an emailSender', () => {
    expect(() => createApp({ config: { ...config, isProduction: true } })).toThrow(
      /emailSender is required in production/,
    );
  });
});

describe('logs across this file', () => {
  it('never contain a password, hash, token or submitted email', () => {
    expect(issuedTokens.length).toBeGreaterThan(0);
    const all = allLogs.join('\n');
    expect(all).not.toContain(PASSWORD);
    expect(all).not.toMatch(/\$2b\$|@example\.org/);
    for (const token of issuedTokens) {
      expect(all).not.toContain(token);
      expect(all).not.toContain(hashToken(token));
    }
  });
});

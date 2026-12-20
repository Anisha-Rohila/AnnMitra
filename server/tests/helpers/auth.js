import bcrypt from 'bcrypt';
import request from 'supertest';
import { expect } from 'vitest';
import { REFRESH_COOKIE_NAME } from '@annmitra/shared';
import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createMemoryMailer } from '../../src/config/mailer.js';
import { createBackgroundSender } from '../../src/modules/auth/backgroundSend.js';
import { createEmailCooldown } from '../../src/modules/auth/emailCooldown.js';
import { User } from '../../src/modules/users/user.model.js';
import { captureLogger } from './logs.js';

export const CLIENT_ORIGIN = 'http://localhost:5173';
export const TEST_SECRET = 'test-secret-'.padEnd(48, 'x');
export const PASSWORD = 'Correct-Horse-9!';

/** Generous limits, so tests that are not about rate limiting never hit one. */
const RELAXED_LIMITS = {
  RATE_LIMIT_LOGIN_PER_ACCOUNT: '1000',
  RATE_LIMIT_AUTH_PER_IP: '1000',
  RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT: '1000',
  RATE_LIMIT_CHANGE_PASSWORD_PER_USER: '1000',
  RATE_LIMIT_API_PER_IP: '5000',
  RATE_LIMIT_UPLOADS_PER_USER: '1000',
};

/**
 * A parsed test config. `env` overrides any variable (e.g. low rate limits, cookie flags).
 * @param {Record<string, string>} [env]
 */
export function testConfig(env = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/unused',
    JWT_ACCESS_SECRET: TEST_SECRET,
    APP_BASE_URL: 'https://annmitra.example.org',
    BCRYPT_ROUNDS: '4',
    ...RELAXED_LIMITS,
    ...env,
  });
}

/**
 * A fresh app with an in-memory outbox and its own rate-limit stores.
 * @param {{ env?: Record<string, string>, mountApiV1?: Function }} [options]
 */
export function buildTestApp({ env, mountApiV1, storage } = {}) {
  const config = testConfig(env);
  const { logger, lines } = captureLogger();
  const mailer = createMemoryMailer();
  const emailSender = createBackgroundSender({ mailer, logger });
  const app = createApp({
    config,
    logger,
    emailSender,
    // `now` reads the global Date on each call, so tests that fake Date also move the cooldown.
    emailCooldown: createEmailCooldown({
      windowMs: config.rateLimit.windowMinutes * 60_000,
      now: () => Date.now(),
    }),
    mountApiV1,
    storage,
  });
  return {
    app,
    config,
    outbox: mailer.outbox,
    logs: lines,
    storage: app.locals.storage,
    settle: () => emailSender.drain(2000),
  };
}

let userCounter = 0;

/**
 * Create a user directly in the database (bcrypt cost 4).
 * @param {Partial<{ email: string, password: string, role: string, partnerType: string,
 *   standing: string, isEmailVerified: boolean, name: string }>} [overrides]
 */
export async function createUser(overrides = {}) {
  userCounter += 1;
  const { password = PASSWORD, ...rest } = overrides;
  return User.create({
    name: 'Test User',
    email: `user${userCounter}-${Date.now()}@example.org`,
    phone: '+919876543210',
    passwordHash: await bcrypt.hash(password, 4),
    role: 'donor',
    isEmailVerified: true,
    ...rest,
  });
}

/**
 * Parse the refresh cookie from a response's Set-Cookie header.
 * @returns {{ value: string, attributes: Record<string, string | true>, raw: string } | null}
 */
export function refreshCookieOf(res) {
  const raw = (res.headers['set-cookie'] ?? []).find((line) =>
    line.startsWith(`${REFRESH_COOKIE_NAME}=`),
  );
  if (!raw) return null;
  const [pair, ...parts] = raw.split(';').map((part) => part.trim());
  const attributes = {};
  for (const part of parts) {
    const [name, ...value] = part.split('=');
    attributes[name.toLowerCase()] = value.length ? value.join('=') : true;
  }
  return { value: decodeURIComponent(pair.slice(REFRESH_COOKIE_NAME.length + 1)), attributes, raw };
}

/** Whether the response clears the refresh cookie (empty value, expiry in the past). */
export function clearsRefreshCookie(res) {
  const cookie = refreshCookieOf(res);
  return (
    cookie !== null &&
    cookie.value === '' &&
    typeof cookie.attributes.expires === 'string' &&
    Date.parse(cookie.attributes.expires) <= Date.now()
  );
}

/**
 * Log in through the API and return the tokens.
 * @param {import('express').Express} app
 * @param {{ email: string, password?: string, rememberMe?: boolean }} credentials
 */
export async function login(app, { email, password = PASSWORD, rememberMe }) {
  const body = { email, password };
  if (rememberMe !== undefined) body.rememberMe = rememberMe;
  const res = await request(app).post('/api/v1/auth/login').send(body);
  expect(res.status).toBe(200);
  const cookie = refreshCookieOf(res);
  return { res, accessToken: res.body.accessToken, refreshToken: cookie.value, cookie };
}

/** A refresh request carrying the given refresh token and an allowed Origin. */
export function refresh(app, refreshToken, origin = CLIENT_ORIGIN) {
  const req = request(app).post('/api/v1/auth/refresh');
  if (origin !== null) req.set('Origin', origin);
  if (refreshToken !== null) req.set('Cookie', `${REFRESH_COOKIE_NAME}=${refreshToken}`);
  return req;
}

/** An authenticated GET /me. */
export function me(app, accessToken) {
  return request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`);
}

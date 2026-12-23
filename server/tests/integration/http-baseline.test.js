import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { AUTH_ERROR_CODES, VALIDATION_CODES, loginSchema } from '@annmitra/shared';
import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { validate } from '../../src/middlewares/validate.js';
import { requireAllowedOrigin } from '../../src/middlewares/requireAllowedOrigin.js';
import { AppError } from '../../src/utils/AppError.js';

/*
 * Milestone 1.2: the HTTP baseline. The routes mounted here are test fixtures for the
 * middleware; no application route exists under /api/v1 yet.
 */

const ALLOWED = 'https://client.example.org';
const FOREIGN = 'https://evil.example.net';

const config = parseEnv({
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/annmitra-test',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  CLIENT_ORIGIN: `${ALLOWED},http://localhost:5173`,
  TRUST_PROXY: '1',
});

/** Fixture routes that exercise each middleware. */
function mountFixtures(router) {
  router.post('/fixtures/login-shape', validate(loginSchema), (req, res) => res.json(req.body));
  router.post('/fixtures/origin-guarded', requireAllowedOrigin(config.clientOrigins), (req, res) =>
    res.status(204).end(),
  );
  router.get('/fixtures/cookies', (req, res) => res.json({ cookies: req.cookies }));
  router.get('/fixtures/ip', (req, res) => res.json({ ip: req.ip }));
  router.post('/fixtures/echo', (req, res) => res.json({ body: req.body ?? null }));
  router.get('/fixtures/app-error', () => {
    throw new AppError(403, AUTH_ERROR_CODES.FORBIDDEN, { message: 'internal detail' });
  });
  router.get('/fixtures/crash', () => {
    throw new Error('database password is hunter2');
  });
  router.get('/fixtures/duplicate-key', () => {
    // Shaped like a MongoDB duplicate-key error, whose message carries the duplicated value.
    const error = new Error(
      'E11000 duplicate key error collection: annmitra.users index: email_1 ' +
        'dup key: { email: "leaked.person@example.org" }\nsecond line: leaked.person@example.org',
    );
    error.name = 'MongoServerError';
    error.code = 11000;
    throw error;
  });
  router.get('/fixtures/async-crash', async () => {
    await Promise.resolve();
    throw new Error('async failure');
  });
}

function captureLogger() {
  const lines = [];
  const stream = new Writable({
    write(chunk, encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { logger: createLogger({ logLevel: 'info' }, stream), lines };
}

function buildApp(overrides = {}) {
  return createApp({
    isDBConnected: () => true,
    config,
    mountApiV1: mountFixtures,
    ...overrides,
  });
}

describe('helmet (app-wide)', () => {
  it('adds security headers to /api/health without changing its status or body', async () => {
    const res = await request(buildApp()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body).sort()).toEqual(['db', 'status', 'timestamp', 'uptimeSeconds']);
  });

  it('adds security headers to /api/v1 responses', async () => {
    const res = await request(buildApp()).get('/api/v1/unknown');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('/api/health isolation from /api/v1 middleware', () => {
  it('sends no CORS headers and no cookie, even for an allowlisted Origin', async () => {
    const res = await request(buildApp())
      .get('/api/health')
      .set('Origin', ALLOWED)
      .set('Cookie', 'annmitra_rt=abc');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('does not parse JSON bodies outside /api/v1', async () => {
    // Malformed JSON would be a 400 if the body parser ran; outside /api/v1 it is a plain 404.
    const res = await request(buildApp())
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{not json');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND' } });
  });
});

describe('CORS on /api/v1', () => {
  it('allows an allowlisted origin with credentials', async () => {
    const res = await request(buildApp()).get('/api/v1/fixtures/cookies').set('Origin', ALLOWED);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers.vary).toMatch(/Origin/);
  });

  it('sends no CORS headers to a foreign origin', async () => {
    const res = await request(buildApp()).get('/api/v1/fixtures/cookies').set('Origin', FOREIGN);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('answers a preflight from an allowlisted origin', async () => {
    const res = await request(buildApp())
      .options('/api/v1/fixtures/login-shape')
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, Authorization');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
    // PUT and PATCH arrived with Phase 3 (profiles, organisations, settings).
    expect(res.headers['access-control-allow-methods']).toBe('GET,POST,PUT,PATCH,DELETE');
    expect(res.headers['access-control-allow-headers']).toBe(
      'Content-Type,Authorization,Idempotency-Key',
    );
  });

  it('keeps CORS headers on a 404 under /api/v1, so the client can read the code', async () => {
    const res = await request(buildApp()).get('/api/v1/does-not-exist').set('Origin', ALLOWED);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND' } });
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });
});

describe('cookie-parser on /api/v1', () => {
  it('parses cookies for /api/v1 routes', async () => {
    const res = await request(buildApp())
      .get('/api/v1/fixtures/cookies')
      .set('Cookie', 'annmitra_rt=abc123');
    expect(res.body.cookies).toEqual({ annmitra_rt: 'abc123' });
  });
});

describe('JSON body parsing on /api/v1', () => {
  it('parses a JSON body', async () => {
    const res = await request(buildApp()).post('/api/v1/fixtures/echo').send({ a: 1 });
    expect(res.body).toEqual({ body: { a: 1 } });
  });

  it('returns 400 VALIDATION_ERROR for malformed JSON', async () => {
    const res = await request(buildApp())
      .post('/api/v1/fixtures/echo')
      .set('Content-Type', 'application/json')
      .send('{"a":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { code: AUTH_ERROR_CODES.VALIDATION_ERROR } });
  });

  it('accepts a body of exactly 10 kB and rejects one byte more with 400', async () => {
    const padding = (size) => JSON.stringify({ p: 'a'.repeat(size - '{"p":""}'.length) });
    const app = buildApp();

    const atLimit = padding(10 * 1024);
    expect(Buffer.byteLength(atLimit)).toBe(10 * 1024);
    const ok = await request(app)
      .post('/api/v1/fixtures/echo')
      .set('Content-Type', 'application/json')
      .send(atLimit);
    expect(ok.status).toBe(200);

    const tooLarge = await request(app)
      .post('/api/v1/fixtures/echo')
      .set('Content-Type', 'application/json')
      .send(padding(10 * 1024 + 1));
    expect(tooLarge.status).toBe(400);
    expect(tooLarge.body).toEqual({ error: { code: AUTH_ERROR_CODES.VALIDATION_ERROR } });
  });

  it('does not parse a non-JSON content type', async () => {
    const res = await request(buildApp())
      .post('/api/v1/fixtures/echo')
      .set('Content-Type', 'text/plain')
      .send('{"a":1}');
    expect(res.body).toEqual({ body: null });
  });
});

describe('validate', () => {
  it('replaces the body with the parsed value: unknown keys such as role are stripped', async () => {
    const res = await request(buildApp())
      .post('/api/v1/fixtures/login-shape')
      .send({ email: '  User@Example.ORG ', password: 'whatever1', role: 'admin', extra: true });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      email: 'user@example.org',
      password: 'whatever1',
      rememberMe: false,
    });
  });

  it('returns 400 VALIDATION_ERROR with a path and code for each issue', async () => {
    const res = await request(buildApp())
      .post('/api/v1/fixtures/login-shape')
      .send({ email: 'not-an-email', rememberMe: 'yes' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.VALIDATION_ERROR);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        { path: 'email', code: VALIDATION_CODES.EMAIL_INVALID },
        { path: 'password', code: VALIDATION_CODES.REQUIRED },
        { path: 'rememberMe', code: VALIDATION_CODES.INVALID_TYPE },
      ]),
    );
    expect(res.body.error.details).toHaveLength(3);
  });

  it('reports a missing body as INVALID_TYPE without echoing input', async () => {
    const res = await request(buildApp()).post('/api/v1/fixtures/login-shape');
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: AUTH_ERROR_CODES.VALIDATION_ERROR,
      details: [{ path: '', code: VALIDATION_CODES.INVALID_TYPE }],
    });
  });

  it('maps a Zod message that is not a validation code to INVALID_TYPE', async () => {
    const app = createApp({
      config,
      mountApiV1: (router) =>
        router.post('/fixtures/plain', validate(z.object({ n: z.number().min(5) })), (req, res) =>
          res.json(req.body),
        ),
    });
    const res = await request(app).post('/api/v1/fixtures/plain').send({ n: 1 });
    expect(res.body.error.details).toEqual([{ path: 'n', code: VALIDATION_CODES.INVALID_TYPE }]);
  });

  describe('topLevelCodes (PASSWORD_UNCHANGED on change-password, PHASE-1 §5)', () => {
    // `a` must be "ok"; `b` must differ from `a` (reported as PASSWORD_UNCHANGED).
    const schema = z.object({ a: z.string(), b: z.string() }).superRefine((body, ctx) => {
      if (body.a !== 'ok') {
        ctx.addIssue({ code: 'custom', path: ['a'], message: VALIDATION_CODES.REQUIRED });
      }
      if (body.a === body.b) {
        ctx.addIssue({
          code: 'custom',
          path: ['b'],
          message: VALIDATION_CODES.PASSWORD_UNCHANGED,
        });
      }
    });
    const appWith = (options) =>
      createApp({
        config,
        mountApiV1: (router) =>
          router.post('/fixtures/promote', validate(schema, options), (req, res) =>
            res.json(req.body),
          ),
      });
    const promoted = { topLevelCodes: [VALIDATION_CODES.PASSWORD_UNCHANGED] };

    it('a listed code that is the only problem becomes the top-level code, without details', async () => {
      const res = await request(appWith(promoted))
        .post('/api/v1/fixtures/promote')
        .send({ a: 'ok', b: 'ok' });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: { code: AUTH_ERROR_CODES.PASSWORD_UNCHANGED } });
    });

    it('a listed code together with another problem stays VALIDATION_ERROR with all details', async () => {
      const res = await request(appWith(promoted))
        .post('/api/v1/fixtures/promote')
        .send({ a: 'bad', b: 'bad' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(AUTH_ERROR_CODES.VALIDATION_ERROR);
      expect(res.body.error.details).toEqual(
        expect.arrayContaining([
          { path: 'a', code: VALIDATION_CODES.REQUIRED },
          { path: 'b', code: VALIDATION_CODES.PASSWORD_UNCHANGED },
        ]),
      );
    });

    it('without topLevelCodes the same problem is an ordinary VALIDATION_ERROR', async () => {
      const res = await request(appWith(undefined))
        .post('/api/v1/fixtures/promote')
        .send({ a: 'ok', b: 'ok' });
      expect(res.body.error).toEqual({
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        details: [{ path: 'b', code: VALIDATION_CODES.PASSWORD_UNCHANGED }],
      });
    });

    it('the field code and the top-level code are the same shared string', () => {
      expect(VALIDATION_CODES.PASSWORD_UNCHANGED).toBe(AUTH_ERROR_CODES.PASSWORD_UNCHANGED);
    });
  });
});

describe('requireAllowedOrigin', () => {
  it('allows an allowlisted Origin', async () => {
    const res = await request(buildApp())
      .post('/api/v1/fixtures/origin-guarded')
      .set('Origin', 'http://localhost:5173');
    expect(res.status).toBe(204);
  });

  it.each([
    ['missing', undefined],
    ['foreign', FOREIGN],
    ['the literal null', 'null'],
    ['a look-alike with a path', `${ALLOWED}/`],
    ['a different port', `${ALLOWED}:8443`],
    ['a different scheme', ALLOWED.replace('https', 'http')],
  ])('returns 403 ORIGIN_NOT_ALLOWED for a %s Origin', async (label, origin) => {
    const req = request(buildApp()).post('/api/v1/fixtures/origin-guarded');
    if (origin !== undefined) req.set('Origin', origin);
    const res = await req;
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: { code: AUTH_ERROR_CODES.ORIGIN_NOT_ALLOWED } });
  });
});

describe('error handler', () => {
  it('sends an AppError as its status and code only', async () => {
    const res = await request(buildApp()).get('/api/v1/fixtures/app-error');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: { code: AUTH_ERROR_CODES.FORBIDDEN } });
  });

  it('turns an unexpected error into 500 INTERNAL_ERROR without leaking its message', async () => {
    const { logger, lines } = captureLogger();
    const res = await request(buildApp({ logger })).get('/api/v1/fixtures/crash');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2/);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({
      level: 50,
      method: 'GET',
      path: '/api/v1/fixtures/crash',
    });
    expect(lines[0]).not.toMatch(/hunter2/);
  });

  it('never logs an email contained in an error message, on any line of it', async () => {
    const { logger, lines } = captureLogger();
    const res = await request(buildApp({ logger })).get('/api/v1/fixtures/duplicate-key');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR' } });

    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/leaked\.person|example\.org|E11000|dup key/);
    const { err } = JSON.parse(lines[0]);
    expect(err).not.toHaveProperty('message');
    expect(err.name).toBe('MongoServerError');
    expect(err.code).toBe(11000);
    // The stack is kept for debugging, but only its frame lines.
    expect(err.stack.length).toBeGreaterThan(0);
    for (const line of err.stack.split('\n')) expect(line).toMatch(/^\s+at /);
  });

  it('handles a rejected promise from an async handler', async () => {
    const res = await request(buildApp()).get('/api/v1/fixtures/async-crash');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR' } });
  });
});

describe('trust proxy', () => {
  it('takes the client IP from X-Forwarded-For when TRUST_PROXY is a hop count', async () => {
    const res = await request(buildApp())
      .get('/api/v1/fixtures/ip')
      .set('X-Forwarded-For', '203.0.113.7');
    expect(res.body.ip).toBe('203.0.113.7');
  });

  it('ignores X-Forwarded-For when TRUST_PROXY is false', async () => {
    const res = await request(createApp({ mountApiV1: mountFixtures }))
      .get('/api/v1/fixtures/ip')
      .set('X-Forwarded-For', '203.0.113.7');
    expect(res.body.ip).not.toBe('203.0.113.7');
  });

  it('accepts an address list', async () => {
    const listConfig = parseEnv({
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/annmitra-test',
      JWT_ACCESS_SECRET: 'x'.repeat(32),
      TRUST_PROXY: 'loopback',
    });
    const res = await request(createApp({ config: listConfig, mountApiV1: mountFixtures }))
      .get('/api/v1/fixtures/ip')
      .set('X-Forwarded-For', '203.0.113.7');
    expect(res.body.ip).toBe('203.0.113.7');
  });
});

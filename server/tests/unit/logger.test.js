import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  createLogger,
  REDACT_CENSOR,
  REDACT_DEPTH,
  REDACTED_KEYS,
} from '../../src/config/logger.js';

/** A logger that writes JSON lines into an array. */
function captureLogger() {
  const lines = [];
  const stream = new Writable({
    write(chunk, encoding, callback) {
      lines.push(...chunk.toString().trim().split('\n'));
      callback();
    },
  });
  const logger = createLogger({ logLevel: 'info' }, stream);
  return { logger, lines };
}

/** Wrap `value` in `depth` levels of objects: { l1: { l2: value } }. */
function nest(value, depth) {
  let object = value;
  for (let level = depth; level >= 1; level -= 1) object = { [`l${level}`]: object };
  return object;
}

describe('createLogger redaction', () => {
  it('removes every sensitive key from the top level down to the configured depth', () => {
    const { logger, lines } = captureLogger();
    for (let depth = 0; depth <= REDACT_DEPTH; depth += 1) {
      const secrets = Object.fromEntries(
        REDACTED_KEYS.map((key) => [key, `secret-${key}-at-${depth}`]),
      );
      logger.info(nest(secrets, depth), 'sensitive');
    }

    expect(lines).toHaveLength(REDACT_DEPTH + 1);
    for (const line of lines) {
      expect(line).not.toMatch(/secret-/);
      expect(line).toContain(REDACT_CENSOR);
    }
  });

  it('redacts the request fields an HTTP log would carry', () => {
    const { logger, lines } = captureLogger();
    logger.info({
      req: {
        headers: { authorization: 'Bearer eyJ.secret', cookie: 'annmitra_rt=secret-rt' },
        body: { email: 'a@example.org', password: 'secret-pw', newPassword: 'secret-new' },
      },
      res: { headers: { 'set-cookie': 'annmitra_rt=secret-rotated' } },
    });

    const entry = JSON.parse(lines[0]);
    expect(entry.req.headers).toEqual({ authorization: REDACT_CENSOR, cookie: REDACT_CENSOR });
    expect(entry.req.body.password).toBe(REDACT_CENSOR);
    expect(entry.req.body.newPassword).toBe(REDACT_CENSOR);
    expect(entry.res.headers['set-cookie']).toBe(REDACT_CENSOR);
    expect(lines[0]).not.toMatch(/secret/);
  });

  it('redacts secrets in the config object', () => {
    const { logger, lines } = captureLogger();
    logger.info({
      config: {
        mongodbUri: 'mongodb://admin:secret-db@host/db',
        jwtAccessSecret: 'secret-jwt',
        smtp: { pass: 'secret-smtp' },
      },
    });
    expect(lines[0]).not.toMatch(/secret/);
  });

  it('keeps non-sensitive fields', () => {
    const { logger, lines } = captureLogger();
    logger.info({ method: 'POST', path: '/api/v1/auth/login', status: 401 }, 'request');
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({ method: 'POST', path: '/api/v1/auth/login', status: 401 });
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EnvValidationError,
  loadEnvFile,
  parseEnv,
  parseOrigin,
  parseTrustProxy,
} from '../../src/config/env.js';

const VALID_URI = 'mongodb://127.0.0.1:27017/annmitra?replicaSet=rs0';
const SECRET = 'a'.repeat(32);

/** The variables every environment requires. */
const REQUIRED = Object.freeze({ MONGODB_URI: VALID_URI, JWT_ACCESS_SECRET: SECRET });

/** A complete, valid production configuration. */
const PRODUCTION = Object.freeze({
  ...REQUIRED,
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb+srv://cluster0.example.mongodb.net/annmitra',
  CLIENT_ORIGIN: 'https://annmitra.example.org',
  APP_BASE_URL: 'https://annmitra.example.org',
  SMTP_HOST: 'smtp.example.org',
  SMTP_PORT: '587',
  SMTP_USER: 'mailer',
  SMTP_PASS: 'smtp-password',
  MAIL_FROM: 'AnnMitra <no-reply@annmitra.example.org>',
  CLOUDINARY_CLOUD_NAME: 'annmitra-test',
  CLOUDINARY_API_KEY: '123456789012345',
  CLOUDINARY_API_SECRET: 'cloudinary-secret',
});

function expectEnvError(source) {
  try {
    parseEnv(source);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvValidationError);
    return error;
  }
  throw new Error('Expected parseEnv to throw EnvValidationError');
}

describe('parseEnv', () => {
  it('applies defaults when only the required variables are set', () => {
    expect(parseEnv(REQUIRED)).toEqual({
      nodeEnv: 'development',
      isProduction: false,
      port: 4000,
      mongodbUri: VALID_URI,
      logLevel: 'info',
      jwtAccessSecret: SECRET,
      clientOrigins: ['http://localhost:5173'],
      appBaseUrl: 'http://localhost:5173',
      cookie: { secure: true, sameSite: 'lax' },
      trustProxy: false,
      bcryptRounds: 12,
      smtp: null,
      cloudinary: null,
      rateLimit: {
        windowMinutes: 15,
        loginPerAccount: 5,
        authPerIp: 100,
        emailActionsPerAccount: 3,
        changePasswordPerUser: 5,
        apiPerIp: 300,
        uploadsPerUser: 20,
      },
    });
  });

  it('parses a full production configuration', () => {
    const config = parseEnv({ ...PRODUCTION, PORT: '8080', LOG_LEVEL: 'warn' });
    expect(config.nodeEnv).toBe('production');
    expect(config.isProduction).toBe(true);
    expect(config.port).toBe(8080);
    expect(config.logLevel).toBe('warn');
    expect(config.clientOrigins).toEqual(['https://annmitra.example.org']);
    expect(config.cookie).toEqual({ secure: true, sameSite: 'lax' });
    expect(config.smtp).toEqual({
      host: 'smtp.example.org',
      port: 587,
      user: 'mailer',
      pass: 'smtp-password',
      from: 'AnnMitra <no-reply@annmitra.example.org>',
    });
  });

  it('returns a deeply frozen object', () => {
    const config = parseEnv({ ...PRODUCTION, TRUST_PROXY: 'loopback' });
    expect(Object.isFrozen(config)).toBe(true);
    for (const key of ['clientOrigins', 'cookie', 'trustProxy', 'smtp', 'rateLimit']) {
      expect(Object.isFrozen(config[key])).toBe(true);
    }
  });

  it('ignores unrelated variables in the source', () => {
    const config = parseEnv({ ...REQUIRED, PATH: '/usr/bin', HOME: '/home/x' });
    expect(Object.keys(config).sort()).toEqual(
      [
        'appBaseUrl',
        'bcryptRounds',
        'clientOrigins',
        'cloudinary',
        'cookie',
        'isProduction',
        'jwtAccessSecret',
        'logLevel',
        'mongodbUri',
        'nodeEnv',
        'port',
        'rateLimit',
        'smtp',
        'trustProxy',
      ].sort(),
    );
  });

  it('rejects a missing MONGODB_URI', () => {
    const error = expectEnvError({ JWT_ACCESS_SECRET: SECRET });
    expect(error.problems).toEqual(['MONGODB_URI: is required']);
  });

  it('treats an empty or blank MONGODB_URI as missing', () => {
    expect(expectEnvError({ ...REQUIRED, MONGODB_URI: '' }).problems).toEqual([
      'MONGODB_URI: is required',
    ]);
    expect(expectEnvError({ ...REQUIRED, MONGODB_URI: '   ' }).problems).toEqual([
      'MONGODB_URI: is required',
    ]);
  });

  it.each(['postgres://localhost/annmitra', 'localhost:27017', 'mongodb://', 'mongodb:// x'])(
    'rejects a non-MongoDB connection string: %s',
    (uri) => {
      const error = expectEnvError({ ...REQUIRED, MONGODB_URI: uri });
      expect(error.problems).toHaveLength(1);
      expect(error.problems[0]).toMatch(/^MONGODB_URI: must be a MongoDB connection string/);
    },
  );

  it.each(['abc', '0', '65536', '-1', '80.5'])('rejects an invalid PORT: %s', (port) => {
    const error = expectEnvError({ ...REQUIRED, PORT: port });
    expect(error.problems).toEqual(['PORT: must be an integer between 1 and 65535']);
  });

  it('falls back to the default PORT when PORT is empty', () => {
    expect(parseEnv({ ...REQUIRED, PORT: '' }).port).toBe(4000);
  });

  it('rejects an unknown NODE_ENV', () => {
    const error = expectEnvError({ ...REQUIRED, NODE_ENV: 'staging' });
    expect(error.problems).toEqual(['NODE_ENV: must be one of: development, test, production']);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    const error = expectEnvError({ ...REQUIRED, LOG_LEVEL: 'verbose' });
    expect(error.problems[0]).toMatch(/^LOG_LEVEL: must be one of:/);
  });

  it('reports every invalid variable at once', () => {
    const error = expectEnvError({ NODE_ENV: 'staging', PORT: 'abc' });
    const names = error.problems.map((line) => line.split(':')[0]).sort();
    expect(names).toEqual(['JWT_ACCESS_SECRET', 'MONGODB_URI', 'NODE_ENV', 'PORT']);
    expect(error.message).toContain('Invalid environment configuration');
  });

  it('reports every production problem at once', () => {
    const error = expectEnvError({ ...REQUIRED, NODE_ENV: 'production', COOKIE_SECURE: 'false' });
    const names = error.problems.map((line) => line.split(':')[0]).sort();
    expect(names).toEqual(
      [
        'APP_BASE_URL',
        'CLIENT_ORIGIN',
        'CLOUDINARY_API_KEY',
        'CLOUDINARY_API_SECRET',
        'CLOUDINARY_CLOUD_NAME',
        'COOKIE_SECURE',
        'MAIL_FROM',
        'SMTP_HOST',
        'SMTP_PASS',
        'SMTP_PORT',
        'SMTP_USER',
      ].sort(),
    );
  });

  it('never echoes received values (secrets) in the error', () => {
    const secret = 'S3cretP@ssw0rd';
    const error = expectEnvError({
      MONGODB_URI: `https://admin:${secret}@cluster0.example.net/annmitra`,
      NODE_ENV: `prod-${secret}`,
      PORT: secret,
      JWT_ACCESS_SECRET: secret,
      CLIENT_ORIGIN: `ftp://${secret}`,
      APP_BASE_URL: secret,
      COOKIE_SECURE: secret,
      COOKIE_SAMESITE: secret,
      TRUST_PROXY: secret,
      BCRYPT_ROUNDS: secret,
      SMTP_PORT: secret,
      RATE_LIMIT_API_PER_IP: secret,
    });
    expect(error.problems).toHaveLength(12);
    expect(error.message).not.toContain(secret);
    expect(JSON.stringify(error.problems)).not.toContain(secret);
  });
});

describe('parseEnv: JWT_ACCESS_SECRET', () => {
  it('is required in every environment', () => {
    for (const NODE_ENV of ['development', 'test', 'production']) {
      const error = expectEnvError({ MONGODB_URI: VALID_URI, NODE_ENV });
      expect(error.problems).toContain('JWT_ACCESS_SECRET: is required');
    }
  });

  it('rejects a secret shorter than 32 bytes and accepts exactly 32', () => {
    expect(expectEnvError({ ...REQUIRED, JWT_ACCESS_SECRET: 'a'.repeat(31) }).problems).toEqual([
      'JWT_ACCESS_SECRET: must be at least 32 bytes',
    ]);
    expect(parseEnv({ ...REQUIRED, JWT_ACCESS_SECRET: 'a'.repeat(32) }).jwtAccessSecret).toBe(
      'a'.repeat(32),
    );
  });

  it('counts UTF-8 bytes, not characters', () => {
    // 11 three-byte characters = 33 bytes, although only 11 characters long.
    expect(parseEnv({ ...REQUIRED, JWT_ACCESS_SECRET: 'अ'.repeat(11) }).jwtAccessSecret).toBe(
      'अ'.repeat(11),
    );
  });

  it('rejects a short secret in production', () => {
    const error = expectEnvError({ ...PRODUCTION, JWT_ACCESS_SECRET: 'short' });
    expect(error.problems).toEqual(['JWT_ACCESS_SECRET: must be at least 32 bytes']);
  });
});

describe('parseEnv: CLIENT_ORIGIN and APP_BASE_URL', () => {
  it('parses a comma-separated, de-duplicated allowlist in canonical form', () => {
    const config = parseEnv({
      ...REQUIRED,
      CLIENT_ORIGIN: 'http://localhost:5173, https://Example.org/, https://example.org:443',
    });
    expect(config.clientOrigins).toEqual(['http://localhost:5173', 'https://example.org']);
  });

  it.each([
    'localhost:5173',
    'ftp://example.org',
    'https://example.org/app',
    'https://example.org?x=1',
    'https://user:pw@example.org',
    'https://example.org,',
    'null',
  ])('rejects an invalid origin: %s', (value) => {
    const error = expectEnvError({ ...REQUIRED, CLIENT_ORIGIN: value });
    expect(error.problems).toEqual([
      'CLIENT_ORIGIN: must be a comma-separated list of origins such as https://example.org',
    ]);
  });

  it('production requires CLIENT_ORIGIN and APP_BASE_URL', () => {
    const source = { ...PRODUCTION };
    delete source.CLIENT_ORIGIN;
    delete source.APP_BASE_URL;
    expect(expectEnvError(source).problems).toEqual([
      'CLIENT_ORIGIN: is required in production',
      'APP_BASE_URL: is required in production',
    ]);
  });

  it('production rejects a non-https CLIENT_ORIGIN, even one entry of several', () => {
    const error = expectEnvError({
      ...PRODUCTION,
      CLIENT_ORIGIN: 'https://annmitra.example.org,http://annmitra.example.org',
    });
    expect(error.problems).toEqual(['CLIENT_ORIGIN: must use https in production']);
  });

  it('production rejects a non-https APP_BASE_URL', () => {
    const error = expectEnvError({ ...PRODUCTION, APP_BASE_URL: 'http://annmitra.example.org' });
    expect(error.problems).toEqual(['APP_BASE_URL: must use https in production']);
  });

  it('keeps a base path and removes the trailing slash from APP_BASE_URL', () => {
    expect(parseEnv({ ...REQUIRED, APP_BASE_URL: 'https://example.org/app/' }).appBaseUrl).toBe(
      'https://example.org/app',
    );
  });

  it('rejects an APP_BASE_URL that is not an absolute http(s) URL', () => {
    expect(expectEnvError({ ...REQUIRED, APP_BASE_URL: '/relative' }).problems).toEqual([
      'APP_BASE_URL: must be an absolute http(s) URL',
    ]);
  });
});

describe('parseEnv: cookie settings', () => {
  it('production rejects COOKIE_SECURE=false', () => {
    expect(expectEnvError({ ...PRODUCTION, COOKIE_SECURE: 'false' }).problems).toEqual([
      'COOKIE_SECURE: false is permitted only in development and test',
    ]);
  });

  it.each(['development', 'test'])('%s accepts COOKIE_SECURE=false', (NODE_ENV) => {
    expect(parseEnv({ ...REQUIRED, NODE_ENV, COOKIE_SECURE: 'false' }).cookie.secure).toBe(false);
  });

  it('rejects a COOKIE_SECURE value other than true or false', () => {
    expect(expectEnvError({ ...REQUIRED, COOKIE_SECURE: 'yes' }).problems).toEqual([
      'COOKIE_SECURE: must be true or false',
    ]);
  });

  it('accepts lax and strict', () => {
    expect(parseEnv({ ...REQUIRED, COOKIE_SAMESITE: 'strict' }).cookie.sameSite).toBe('strict');
    expect(parseEnv({ ...REQUIRED, COOKIE_SAMESITE: 'lax' }).cookie.sameSite).toBe('lax');
  });

  it.each(['development', 'test', 'production'])(
    '%s rejects COOKIE_SAMESITE=none and unknown values',
    (NODE_ENV) => {
      for (const value of ['none', 'None', 'Lax', 'loose']) {
        const error = expectEnvError({ ...PRODUCTION, NODE_ENV, COOKIE_SAMESITE: value });
        expect(error.problems).toEqual(['COOKIE_SAMESITE: must be lax or strict']);
      }
    },
  );
});

describe('parseEnv: BCRYPT_ROUNDS', () => {
  it('test accepts a low BCRYPT_ROUNDS', () => {
    expect(parseEnv({ ...REQUIRED, NODE_ENV: 'test', BCRYPT_ROUNDS: '4' }).bcryptRounds).toBe(4);
  });

  it.each(['development', 'production'])('%s rejects BCRYPT_ROUNDS other than 12', (NODE_ENV) => {
    for (const value of ['4', '10', '13']) {
      const error = expectEnvError({ ...PRODUCTION, NODE_ENV, BCRYPT_ROUNDS: value });
      expect(error.problems).toEqual(['BCRYPT_ROUNDS: must be 12 unless NODE_ENV is test']);
    }
    expect(parseEnv({ ...PRODUCTION, NODE_ENV, BCRYPT_ROUNDS: '12' }).bcryptRounds).toBe(12);
  });

  it.each(['3', '32', 'abc', '10.5', '-4'])('rejects an out-of-range value: %s', (value) => {
    expect(
      expectEnvError({ ...REQUIRED, NODE_ENV: 'test', BCRYPT_ROUNDS: value }).problems,
    ).toEqual(['BCRYPT_ROUNDS: must be an integer between 4 and 31']);
  });
});

describe('parseEnv: SMTP', () => {
  it.each(['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'])(
    'production rejects a missing %s',
    (key) => {
      const source = { ...PRODUCTION };
      delete source[key];
      expect(expectEnvError(source).problems).toEqual([`${key}: is required in production`]);
    },
  );

  it('is optional outside production', () => {
    expect(parseEnv(REQUIRED).smtp).toBeNull();
  });

  it('rejects a partial SMTP configuration outside production', () => {
    const error = expectEnvError({ ...REQUIRED, SMTP_HOST: 'smtp.example.org' });
    expect(error.problems).toEqual([
      'SMTP_PORT: is required when any SMTP setting is given',
      'SMTP_USER: is required when any SMTP setting is given',
      'SMTP_PASS: is required when any SMTP setting is given',
      'MAIL_FROM: is required when any SMTP setting is given',
    ]);
  });

  it('rejects an invalid SMTP_PORT', () => {
    expect(expectEnvError({ ...PRODUCTION, SMTP_PORT: '70000' }).problems).toEqual([
      'SMTP_PORT: must be an integer between 1 and 65535',
    ]);
  });
});

describe('parseEnv: rate limits', () => {
  const VARIABLES = {
    RATE_LIMIT_WINDOW_MINUTES: 'windowMinutes',
    RATE_LIMIT_LOGIN_PER_ACCOUNT: 'loginPerAccount',
    RATE_LIMIT_AUTH_PER_IP: 'authPerIp',
    RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT: 'emailActionsPerAccount',
    RATE_LIMIT_CHANGE_PASSWORD_PER_USER: 'changePasswordPerUser',
    RATE_LIMIT_API_PER_IP: 'apiPerIp',
    RATE_LIMIT_UPLOADS_PER_USER: 'uploadsPerUser',
  };

  it.each(Object.entries(VARIABLES))('reads %s', (variable, key) => {
    expect(parseEnv({ ...REQUIRED, [variable]: '42' }).rateLimit[key]).toBe(42);
  });

  it.each(Object.keys(VARIABLES))('%s must be a positive integer', (variable) => {
    for (const value of ['0', '-1', '1.5', 'abc', '1e3', '01', '99999999999999999999']) {
      expect(expectEnvError({ ...REQUIRED, [variable]: value }).problems).toEqual([
        `${variable}: must be a positive integer`,
      ]);
    }
  });
});

describe('parseEnv: TRUST_PROXY', () => {
  it('defaults to false and parses false, hop counts and address lists', () => {
    expect(parseEnv(REQUIRED).trustProxy).toBe(false);
    expect(parseEnv({ ...REQUIRED, TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(parseEnv({ ...REQUIRED, TRUST_PROXY: '1' }).trustProxy).toBe(1);
    expect(parseEnv({ ...REQUIRED, TRUST_PROXY: 'loopback, 10.0.0.0/8, ::1' }).trustProxy).toEqual([
      'loopback',
      '10.0.0.0/8',
      '::1',
    ]);
  });

  it.each(['true', 'yes', '10.0.0.0/33', '300.1.1.1', '::1/129', '10.0.0.1/8/1', '101', ','])(
    'rejects %s',
    (value) => {
      expect(parseTrustProxy(value)).toBeNull();
      expect(expectEnvError({ ...REQUIRED, TRUST_PROXY: value }).problems).toEqual([
        'TRUST_PROXY: must be false, a hop count, or a comma-separated list of addresses or subnets',
      ]);
    },
  );
});

describe('parseOrigin', () => {
  it('returns the canonical origin', () => {
    expect(parseOrigin(' HTTPS://Example.ORG:443/ ')).toBe('https://example.org');
    expect(parseOrigin('http://localhost:5173')).toBe('http://localhost:5173');
  });
});

describe('loadEnvFile', () => {
  let dir;
  const keys = ['ANNMITRA_TEST_FROM_FILE', 'ANNMITRA_TEST_PRESET'];

  afterEach(() => {
    for (const key of keys) delete process.env[key];
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('does nothing when the file does not exist', () => {
    expect(() => loadEnvFile(join(tmpdir(), 'annmitra-missing-dir', '.env'))).not.toThrow();
  });

  it('loads variables from the file without overriding the real environment', () => {
    dir = mkdtempSync(join(tmpdir(), 'annmitra-env-'));
    const file = join(dir, '.env');
    writeFileSync(file, 'ANNMITRA_TEST_FROM_FILE=from-file\nANNMITRA_TEST_PRESET=from-file\n');
    process.env.ANNMITRA_TEST_PRESET = 'from-environment';

    loadEnvFile(file);

    expect(process.env.ANNMITRA_TEST_FROM_FILE).toBe('from-file');
    expect(process.env.ANNMITRA_TEST_PRESET).toBe('from-environment');
  });
});

describe('parseEnv: Cloudinary (PHASE-3 §7)', () => {
  const CLOUDINARY = {
    CLOUDINARY_CLOUD_NAME: 'demo',
    CLOUDINARY_API_KEY: 'key',
    CLOUDINARY_API_SECRET: 'secret',
  };

  it('reads all three settings together', () => {
    expect(parseEnv({ ...REQUIRED, ...CLOUDINARY }).cloudinary).toEqual({
      cloudName: 'demo',
      apiKey: 'key',
      apiSecret: 'secret',
    });
  });

  it.each(Object.keys(CLOUDINARY))('refuses a partial configuration without %s', (missing) => {
    const source = { ...REQUIRED, ...CLOUDINARY };
    delete source[missing];
    const error = expectEnvError(source);
    expect(error.problems).toContain(
      `${missing}: is required when any Cloudinary setting is given`,
    );
  });

  it('refuses an invalid cloud name without echoing it', () => {
    const error = expectEnvError({ ...REQUIRED, ...CLOUDINARY, CLOUDINARY_CLOUD_NAME: 'a/b?x' });
    expect(error.message).not.toContain('a/b?x');
  });
});

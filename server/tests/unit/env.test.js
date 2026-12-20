import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvValidationError, loadEnvFile, parseEnv } from '../../src/config/env.js';

const VALID_URI = 'mongodb://127.0.0.1:27017/annmitra?replicaSet=rs0';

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
  it('applies defaults when only MONGODB_URI is set', () => {
    expect(parseEnv({ MONGODB_URI: VALID_URI })).toEqual({
      nodeEnv: 'development',
      isProduction: false,
      port: 4000,
      mongodbUri: VALID_URI,
      logLevel: 'info',
    });
  });

  it('parses a full production configuration', () => {
    const config = parseEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      MONGODB_URI: 'mongodb+srv://cluster0.example.mongodb.net/annmitra',
      LOG_LEVEL: 'warn',
    });
    expect(config.nodeEnv).toBe('production');
    expect(config.isProduction).toBe(true);
    expect(config.port).toBe(8080);
    expect(config.logLevel).toBe('warn');
  });

  it('returns a frozen object', () => {
    const config = parseEnv({ MONGODB_URI: VALID_URI });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('ignores unrelated variables in the source', () => {
    const config = parseEnv({ MONGODB_URI: VALID_URI, PATH: '/usr/bin', HOME: '/home/x' });
    expect(Object.keys(config).sort()).toEqual(
      ['isProduction', 'logLevel', 'mongodbUri', 'nodeEnv', 'port'].sort(),
    );
  });

  it('rejects a missing MONGODB_URI', () => {
    const error = expectEnvError({});
    expect(error.problems).toEqual(['MONGODB_URI: is required']);
  });

  it('treats an empty or blank MONGODB_URI as missing', () => {
    expect(expectEnvError({ MONGODB_URI: '' }).problems).toEqual(['MONGODB_URI: is required']);
    expect(expectEnvError({ MONGODB_URI: '   ' }).problems).toEqual(['MONGODB_URI: is required']);
  });

  it.each(['postgres://localhost/annmitra', 'localhost:27017', 'mongodb://', 'mongodb:// x'])(
    'rejects a non-MongoDB connection string: %s',
    (uri) => {
      const error = expectEnvError({ MONGODB_URI: uri });
      expect(error.problems).toHaveLength(1);
      expect(error.problems[0]).toMatch(/^MONGODB_URI: must be a MongoDB connection string/);
    },
  );

  it.each(['abc', '0', '65536', '-1', '80.5'])('rejects an invalid PORT: %s', (port) => {
    const error = expectEnvError({ MONGODB_URI: VALID_URI, PORT: port });
    expect(error.problems).toEqual(['PORT: must be an integer between 1 and 65535']);
  });

  it('falls back to the default PORT when PORT is empty', () => {
    expect(parseEnv({ MONGODB_URI: VALID_URI, PORT: '' }).port).toBe(4000);
  });

  it('rejects an unknown NODE_ENV', () => {
    const error = expectEnvError({ MONGODB_URI: VALID_URI, NODE_ENV: 'staging' });
    expect(error.problems).toEqual(['NODE_ENV: must be one of: development, test, production']);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    const error = expectEnvError({ MONGODB_URI: VALID_URI, LOG_LEVEL: 'verbose' });
    expect(error.problems[0]).toMatch(/^LOG_LEVEL: must be one of:/);
  });

  it('reports every invalid variable at once', () => {
    const error = expectEnvError({ NODE_ENV: 'staging', PORT: 'abc' });
    const names = error.problems.map((line) => line.split(':')[0]).sort();
    expect(names).toEqual(['MONGODB_URI', 'NODE_ENV', 'PORT']);
    expect(error.message).toContain('Invalid environment configuration');
  });

  it('never echoes received values (secrets) in the error', () => {
    const secret = 'S3cretP@ssw0rd';
    const error = expectEnvError({
      MONGODB_URI: `https://admin:${secret}@cluster0.example.net/annmitra`,
      NODE_ENV: `prod-${secret}`,
      PORT: secret,
    });
    expect(error.message).not.toContain(secret);
    expect(JSON.stringify(error.problems)).not.toContain(secret);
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

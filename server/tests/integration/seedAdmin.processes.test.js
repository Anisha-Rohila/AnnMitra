import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { User } from '../../src/modules/users/user.model.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { AdminSeedLock } from '../../src/modules/users/adminSeedLock.model.js';
import { clearDatabase, startTestDatabase, testDatabaseUri } from '../helpers/db.js';
import { createUser } from '../helpers/auth.js';

/*
 * Admin seeding across independent executions (PHASE-1 §6 "Admin seed lock"): separate
 * Node processes, each with its own MongoDB connection, seed at the same moment.
 */

const DB_NAME = 'annmitra-seed-processes';
const WORKER = fileURLToPath(new URL('../helpers/seedAdminProcess.js', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('../..', import.meta.url));
const PROCESSES = 5;
const PASSWORD = 'Admin-Pass-2026!';
let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase(DB_NAME);
  await Promise.all([User.init(), AuditLog.init(), AdminSeedLock.init()]);
});

afterAll(async () => {
  await stopDatabase?.();
});

beforeEach(async () => {
  await clearDatabase();
});

/** A clean environment for a worker: no inherited SEED_*, SMTP_* or other app settings. */
function workerEnv(overrides) {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !/^(SEED_|SMTP_|MAIL_|RATE_LIMIT_|COOKIE_|CLIENT_ORIGIN|APP_BASE_URL|TRUST_PROXY|JWT_|MONGODB_|LOG_LEVEL|PORT|NODE_ENV|BCRYPT_)/.test(
          key,
        ),
    ),
  );
  return {
    ...inherited,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    MONGODB_URI: testDatabaseUri(DB_NAME),
    JWT_ACCESS_SECRET: 'seed-process-test-secret'.padEnd(40, 'x'),
    BCRYPT_ROUNDS: '4',
    SEED_ADMIN_NAME: 'Site Admin',
    SEED_ADMIN_PHONE: '+919812345678',
    SEED_ADMIN_PASSWORD: PASSWORD,
    ...overrides,
  };
}

/** Run one worker process. @returns {Promise<{ code: number, stdout: string, stderr: string }>} */
function runWorker(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WORKER], { cwd: SERVER_DIR, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** Start `count` workers that all begin seeding at the same moment. */
function runConcurrently(mode, count, emailFor) {
  const startAt = String(Date.now() + 5000);
  return Promise.all(
    Array.from({ length: count }, (_, i) =>
      runWorker(
        workerEnv({
          SEED_WORKER_MODE: mode,
          SEED_WORKER_START_AT: startAt,
          SEED_ADMIN_EMAIL: emailFor(i),
        }),
      ),
    ),
  );
}

describe('admin seed across independent processes', () => {
  it('processes seeding at once with different emails create exactly one admin', async () => {
    const results = await runConcurrently('core', PROCESSES, (i) => `admin-${i}@example.org`);
    for (const result of results) {
      expect(result.code, result.stderr).toBe(0);
    }
    const statuses = results.map((result) => JSON.parse(result.stdout.trim()).status);
    expect(statuses.filter((status) => status === 'created')).toHaveLength(1);
    expect(statuses.filter((status) => status === 'already_exists')).toHaveLength(PROCESSES - 1);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await User.countDocuments()).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'admin.seeded' })).toBe(1);
  }, 90_000);

  it('the command-line program run in parallel processes creates one admin and never prints secrets', async () => {
    const results = await runConcurrently('cli', PROCESSES, (i) => `cli-admin-${i}@example.org`);
    const output = results.map((result) => result.stdout + result.stderr).join('\n');
    for (const result of results) expect(result.code, result.stderr).toBe(0);
    expect(output.match(/Admin account created\./g)).toHaveLength(1);
    expect(output.match(/An admin account already exists/g)).toHaveLength(PROCESSES - 1);
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain('@example.org');
    expect(output).not.toContain('+919812345678');
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
  }, 90_000);
});

describe('runSeedAdminCli (the npm run seed:admin program, in its own process)', () => {
  const run = async (overrides) => {
    const result = await runWorker(
      workerEnv({
        SEED_WORKER_MODE: 'cli',
        SEED_WORKER_START_AT: '0',
        SEED_ADMIN_EMAIL: 'admin@example.org',
        ...overrides,
      }),
    );
    return { code: result.code, out: result.stdout, err: result.stderr };
  };

  it(
    'without a password and without a terminal it explains why and exits 1',
    { timeout: 60_000 },
    async () => {
      const result = await run({ SEED_ADMIN_PASSWORD: '' });
      expect(result.code).toBe(1);
      expect(result.err).toContain('SEED_ADMIN_PASSWORD is not set and there is no terminal');
      expect(await User.countDocuments()).toBe(0);
    },
  );

  it(
    'names invalid variables without printing their values, and exits 1',
    { timeout: 60_000 },
    async () => {
      const result = await run({ SEED_ADMIN_PHONE: '12345', SEED_ADMIN_PASSWORD: 'short' });
      expect(result.code).toBe(1);
      expect(result.err).toContain('SEED_ADMIN_PHONE');
      expect(result.err).toContain('SEED_ADMIN_PASSWORD');
      expect(result.err).not.toContain('12345');
      expect(result.err).not.toContain('short');
    },
  );

  it(
    'an invalid server environment is reported by variable name and exits 1',
    { timeout: 60_000 },
    async () => {
      const result = await run({ JWT_ACCESS_SECRET: 'too-short' });
      expect(result.code).toBe(1);
      expect(result.err).toContain('JWT_ACCESS_SECRET');
      expect(result.err).not.toContain('too-short');
    },
  );

  it(
    'refuses an email owned by a non-admin with a clear message and exit 1',
    { timeout: 60_000 },
    async () => {
      await createUser({ email: 'admin@example.org', role: 'donor' });
      const result = await run({});
      expect(result.code).toBe(1);
      expect(result.err).toContain('belongs to an existing non-admin account');
      expect((await User.findOne({ email: 'admin@example.org' })).role).toBe('donor');
    },
  );

  it('creates, then reports an existing admin; both exit 0', { timeout: 60_000 }, async () => {
    const first = await run({});
    expect(first.code).toBe(0);
    expect(first.out.trim()).toBe('Admin account created.');
    const second = await run({ SEED_ADMIN_EMAIL: 'other@example.org' });
    expect(second.code).toBe(0);
    expect(second.out).toContain('An admin account already exists');
  });
});

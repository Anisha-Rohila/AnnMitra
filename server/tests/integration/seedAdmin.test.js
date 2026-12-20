import { PassThrough } from 'node:stream';
import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { User } from '../../src/modules/users/user.model.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { AdminSeedLock } from '../../src/modules/users/adminSeedLock.model.js';
import {
  SEED_ADMIN_STATUS,
  SeedAdminError,
  promptHidden,
  seedAdmin,
} from '../../src/scripts/seedAdmin.js';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { createUser } from '../helpers/auth.js';

const INPUT = {
  name: 'Site Admin',
  email: 'Admin@Example.org',
  phone: '+919812345678',
  password: 'Admin-Pass-2026!',
};
const OPTIONS = { bcryptRounds: 4 };
let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-seed');
  await Promise.all([User.init(), AuditLog.init(), AdminSeedLock.init()]);
});

afterAll(async () => {
  await stopDatabase?.();
});

beforeEach(async () => {
  await clearDatabase();
});

describe('seedAdmin', () => {
  it('creates exactly one verified admin with a bcrypt hash, audited with ip "system"', async () => {
    const result = await seedAdmin(INPUT, OPTIONS);
    expect(result.status).toBe(SEED_ADMIN_STATUS.CREATED);

    const admins = await User.find({ role: 'admin' }).select('+passwordHash');
    expect(admins).toHaveLength(1);
    const [admin] = admins;
    expect(String(admin._id)).toBe(result.userId);
    expect(admin.email).toBe('admin@example.org');
    expect(admin.isEmailVerified).toBe(true);
    expect(admin.standing).toBe('active');
    expect(admin.passwordHash).not.toContain(INPUT.password);
    expect(await bcrypt.compare(INPUT.password, admin.passwordHash)).toBe(true);

    const audits = await AuditLog.find().lean();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'admin.seeded',
      entity: 'user',
      entityId: result.userId,
      ip: 'system',
    });
    expect(JSON.stringify(audits)).not.toContain(INPUT.password);
  });

  it('a second run changes nothing', async () => {
    await seedAdmin(INPUT, OPTIONS);
    const again = await seedAdmin({ ...INPUT, email: 'second@example.org' }, OPTIONS);
    expect(again).toEqual({ status: SEED_ADMIN_STATUS.ALREADY_EXISTS });
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await User.countDocuments()).toBe(1);
    expect(await AuditLog.countDocuments()).toBe(1);
  });

  it.each([
    ['too short', 'short'],
    ['over 72 bytes', 'é'.repeat(37)],
    ['missing', undefined],
  ])('refuses a weak or invalid password (%s) and creates nothing', async (label, password) => {
    await expect(seedAdmin({ ...INPUT, password }, OPTIONS)).rejects.toMatchObject({
      name: 'SeedAdminError',
      reason: 'INVALID_INPUT',
      fields: ['SEED_ADMIN_PASSWORD'],
    });
    expect(await User.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  it('names every invalid variable without echoing values', async () => {
    const error = await seedAdmin(
      { name: '', email: 'not-an-email', phone: '12345', password: 'Admin-Pass-2026!' },
      OPTIONS,
    ).catch((caught) => caught);
    expect(error).toBeInstanceOf(SeedAdminError);
    expect(error.fields.sort()).toEqual(
      ['SEED_ADMIN_EMAIL', 'SEED_ADMIN_NAME', 'SEED_ADMIN_PHONE'].sort(),
    );
    expect(error.message).not.toContain('not-an-email');
    expect(error.message).not.toContain('Admin-Pass-2026!');
  });

  it('refuses an email that belongs to a non-admin and does not promote it', async () => {
    const donor = await createUser({ email: 'admin@example.org', role: 'donor' });
    await expect(seedAdmin(INPUT, OPTIONS)).rejects.toMatchObject({ reason: 'EMAIL_IN_USE' });
    const unchanged = await User.findById(donor._id);
    expect(unchanged.role).toBe('donor');
    expect(await User.countDocuments({ role: 'admin' })).toBe(0);
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  it('an existing admin wins even when the given email is new', async () => {
    await createUser({ role: 'admin', email: 'boss@example.org' });
    const result = await seedAdmin(INPUT, OPTIONS);
    expect(result.status).toBe(SEED_ADMIN_STATUS.ALREADY_EXISTS);
    expect(await User.exists({ email: 'admin@example.org' })).toBeNull();
  });
});

describe('seedAdmin phone (PHASE-1 §7: SEED_ADMIN_PHONE is mandatory)', () => {
  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not E.164', '09812345678'],
    ['not an Indian mobile', '+14155550123'],
  ])('refuses a %s phone and creates nothing', async (label, phone) => {
    await expect(seedAdmin({ ...INPUT, phone }, OPTIONS)).rejects.toMatchObject({
      reason: 'INVALID_INPUT',
      fields: ['SEED_ADMIN_PHONE'],
    });
    expect(await User.countDocuments()).toBe(0);
  });

  it('stores the given phone unchanged', async () => {
    await seedAdmin(INPUT, OPTIONS);
    expect((await User.findOne({ role: 'admin' })).phone).toBe(INPUT.phone);
  });
});

describe('seedAdmin under concurrency', () => {
  const ROUNDS = 5;
  const PARALLEL = 6;

  it('concurrent seeds with different emails create exactly one admin', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await clearDatabase();
      const results = await Promise.allSettled(
        Array.from({ length: PARALLEL }, (_, i) =>
          seedAdmin({ ...INPUT, email: `admin${round}-${i}@example.org` }, OPTIONS),
        ),
      );
      expect(
        results.every((r) => r.status === 'fulfilled'),
        `round ${round}`,
      ).toBe(true);
      const statuses = results.map((r) => r.value.status);
      expect(statuses.filter((s) => s === SEED_ADMIN_STATUS.CREATED)).toHaveLength(1);
      expect(statuses.filter((s) => s === SEED_ADMIN_STATUS.ALREADY_EXISTS)).toHaveLength(
        PARALLEL - 1,
      );
      expect(await User.countDocuments({ role: 'admin' })).toBe(1);
      expect(await User.countDocuments()).toBe(1);
      expect(await AuditLog.countDocuments({ action: 'admin.seeded' })).toBe(1);
    }
  });

  it('concurrent seeds with the same email create exactly one admin', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: PARALLEL }, () => seedAdmin(INPUT, OPTIONS)),
    );
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(results.filter((r) => r.value.status === SEED_ADMIN_STATUS.CREATED)).toHaveLength(1);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await AuditLog.countDocuments()).toBe(1);
  });

  it('an existing admin still means no change, and the lock does not block a later re-seed', async () => {
    await seedAdmin(INPUT, OPTIONS);
    expect(await AdminSeedLock.countDocuments()).toBe(1);
    expect((await seedAdmin({ ...INPUT, email: 'x@example.org' }, OPTIONS)).status).toBe(
      SEED_ADMIN_STATUS.ALREADY_EXISTS,
    );
    // If every admin is later removed (outside Phase 1), seeding works again.
    await User.deleteMany({ role: 'admin' });
    const again = await seedAdmin({ ...INPUT, email: 'new-admin@example.org' }, OPTIONS);
    expect(again.status).toBe(SEED_ADMIN_STATUS.CREATED);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
  });
});

describe('promptHidden', () => {
  it('refuses to prompt without a terminal', async () => {
    const input = new PassThrough();
    await expect(promptHidden('pw: ', { input, output: new PassThrough() })).rejects.toThrow(
      /no terminal/,
    );
  });

  it('reads the answer without echoing it', async () => {
    const input = new PassThrough();
    input.isTTY = true;
    input.setRawMode = () => input;
    const output = new PassThrough();
    let written = '';
    output.on('data', (chunk) => {
      written += chunk.toString();
    });
    const answer = promptHidden('pw: ', { input, output });
    input.write('Secret-Typed-1\n');
    expect(await answer).toBe('Secret-Typed-1');
    expect(written).toContain('pw: ');
    expect(written).not.toContain('Secret-Typed-1');
  });
});

import { Writable } from 'node:stream';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
  AUDIT_SYSTEM_IP,
  AUDIT_SYSTEM_IP_ACTIONS,
  AUDIT_UNKNOWN_ENTITY_ID,
} from '../../src/modules/audit/audit.constants.js';
import { InvalidAuditEntryError } from '../../src/modules/audit/audit.sanitize.js';
import { recordAudit, recordAuditBestEffort } from '../../src/modules/audit/audit.service.js';
import { createLogger } from '../../src/config/logger.js';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';

const IP = '203.0.113.7';
const SECRET_PASSWORD = 'Hunter2-Secret-Pass';
const SUBMITTED_EMAIL = 'attacker-guess@example.org';

let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-audit');
  await AuditLog.init();
});

afterAll(async () => {
  await stopDatabase?.();
});

beforeEach(async () => {
  await clearDatabase();
});

const objectId = () => new mongoose.Types.ObjectId();

function entry(overrides = {}) {
  const userId = objectId();
  return {
    action: AUDIT_ACTIONS.LOGIN_SUCCEEDED,
    entity: AUDIT_ENTITIES.USER,
    entityId: userId,
    actor: userId,
    ip: IP,
    ...overrides,
  };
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

async function expectRejected(input, reason) {
  await expect(recordAudit(input)).rejects.toMatchObject({
    name: 'InvalidAuditEntryError',
    reason,
  });
  expect(await AuditLog.countDocuments()).toBe(0);
}

describe('recordAudit', () => {
  it.each(Object.values(AUDIT_ACTIONS))('writes exactly one entry for %s', async (action) => {
    const actor = objectId();
    const stored = await recordAudit({
      action,
      entity: AUDIT_ENTITIES.USER,
      entityId: actor,
      actor,
      after: { standing: 'active' },
      ip: IP,
    });

    const all = await AuditLog.find().lean();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      action,
      entity: 'user',
      entityId: actor.toString(),
      after: { standing: 'active' },
    });
    expect(all[0].actor.equals(actor)).toBe(true);
    expect(all[0].createdAt).toBeInstanceOf(Date);
    expect(String(stored._id)).toBe(String(all[0]._id));
  });

  it('accepts a string actor and entityId, and a session entity', async () => {
    const actor = objectId().toString();
    const sessionId = objectId().toString();
    await recordAudit(
      entry({
        action: AUDIT_ACTIONS.SESSION_REVOKED,
        entity: AUDIT_ENTITIES.SESSION,
        entityId: sessionId,
        actor,
      }),
    );
    const stored = await AuditLog.findOne().lean();
    expect(stored.entityId).toBe(sessionId);
    expect(stored.actor.toString()).toBe(actor);
  });

  it('accepts IPv6 addresses', async () => {
    await recordAudit(entry({ ip: '2001:db8::1' }));
    expect((await AuditLog.findOne().lean()).ip).toBe('2001:db8::1');
  });

  it('stores a sanitised copy of before and after', async () => {
    const before = { standing: 'active', at: new Date('2026-12-20T00:00:00Z') };
    await recordAudit(
      entry({
        action: AUDIT_ACTIONS.PASSWORD_CHANGED,
        before,
        after: { standing: 'suspended', extra: undefined },
      }),
    );
    const stored = await AuditLog.findOne().lean();
    expect(stored.before).toEqual(before);
    expect(stored.after).toEqual({ standing: 'suspended' });
  });

  describe('rejects and writes nothing', () => {
    it.each([
      ['an unknown action', { action: 'user.deleted' }, 'UNKNOWN_ACTION'],
      ['a missing action', { action: undefined }, 'UNKNOWN_ACTION'],
      ['an unknown entity', { entity: 'pickup' }, 'UNKNOWN_ENTITY'],
      ['a missing entityId', { entityId: undefined }, 'INVALID_ENTITY_ID'],
      ['an empty entityId', { entityId: '' }, 'INVALID_ENTITY_ID'],
      ['an over-long entityId', { entityId: 'x'.repeat(65) }, 'INVALID_ENTITY_ID'],
      ['a non-string entityId', { entityId: { $ne: null } }, 'INVALID_ENTITY_ID'],
      ['an invalid actor', { actor: 'not-an-id' }, 'INVALID_ACTOR'],
      ['a missing ip', { ip: undefined }, 'INVALID_IP'],
      ['a non-IP ip', { ip: 'localhost' }, 'INVALID_IP'],
      ['an empty ip', { ip: '' }, 'INVALID_IP'],
      ['a password in after', { after: { password: SECRET_PASSWORD } }, 'SENSITIVE_KEY'],
      ['a password_hash in before', { before: { password_hash: 'x' } }, 'SENSITIVE_KEY'],
      ['a nested refresh_token', { after: { s: { refresh_token: 'x' } } }, 'SENSITIVE_KEY'],
      ['a bcrypt value', { after: { note: '$2b$12$abcdefghijklmnopqrstuu' } }, 'SENSITIVE_VALUE'],
    ])('%s', async (label, overrides, reason) => {
      await expectRejected(entry(overrides), reason);
    });

    it('a non-object entry', async () => {
      await expectRejected(null, 'INVALID_ENTRY');
    });
  });

  describe(`ip '${AUDIT_SYSTEM_IP}' (decision A4, ADR-0015 D17)`, () => {
    const OTHER_ACTIONS = Object.values(AUDIT_ACTIONS).filter(
      (action) => !AUDIT_SYSTEM_IP_ACTIONS.includes(action),
    );

    it("is allowed for exactly D17's three and ADR-0016's four approved actions (seven)", () => {
      expect([...AUDIT_SYSTEM_IP_ACTIONS].sort()).toEqual([
        'admin.seeded',
        'donation.expired',
        'donation.recheck_failed',
        'donation.unallocated',
        'food_safety_rule.created',
        'offer.created',
        'offer.expired',
      ]);
      for (const action of [
        'offer.accepted',
        'offer.declined',
        'donation.relisted',
        'donation.cancelled',
      ]) {
        expect(OTHER_ACTIONS).toContain(action);
      }
      expect(Object.isFrozen(AUDIT_SYSTEM_IP_ACTIONS)).toBe(true);
      expect(OTHER_ACTIONS).toContain(AUDIT_ACTIONS.DONATION_CANCELLED);
    });

    it.each(AUDIT_SYSTEM_IP_ACTIONS)('is accepted for %s with no actor', async (action) => {
      await recordAudit(entry({ action, actor: undefined, ip: AUDIT_SYSTEM_IP }));
      const stored = await AuditLog.find().lean();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ action, ip: 'system' });
      expect(stored[0]).not.toHaveProperty('actor');
    });

    it.each(AUDIT_SYSTEM_IP_ACTIONS)('is accepted for %s with a null actor', async (action) => {
      await recordAudit(entry({ action, actor: null, ip: AUDIT_SYSTEM_IP }));
      const [stored] = await AuditLog.find().lean();
      expect(stored).toMatchObject({ action, ip: 'system' });
      expect(stored).not.toHaveProperty('actor');
    });

    it.each(AUDIT_SYSTEM_IP_ACTIONS)(
      'is refused for %s with an actor, storing nothing',
      async (action) => {
        await expectRejected(
          entry({ action, actor: objectId(), ip: AUDIT_SYSTEM_IP }),
          'SYSTEM_ACTOR_NOT_ALLOWED',
        );
        await expectRejected(
          entry({ action, actor: objectId().toString(), ip: AUDIT_SYSTEM_IP }),
          'SYSTEM_ACTOR_NOT_ALLOWED',
        );
      },
    );

    it.each(AUDIT_SYSTEM_IP_ACTIONS)(
      'still refuses a malformed actor for %s first',
      async (action) => {
        await expectRejected(
          entry({ action, actor: 'not-an-id', ip: AUDIT_SYSTEM_IP }),
          'INVALID_ACTOR',
        );
      },
    );

    it.each(OTHER_ACTIONS)('is refused for %s, with an actor', async (action) => {
      await expectRejected(entry({ action, ip: AUDIT_SYSTEM_IP }), 'INVALID_IP');
    });

    it.each(OTHER_ACTIONS)('is refused for %s, without an actor', async (action) => {
      await expectRejected(entry({ action, actor: undefined, ip: AUDIT_SYSTEM_IP }), 'INVALID_IP');
    });

    it.each(AUDIT_SYSTEM_IP_ACTIONS)(
      'leaves a real client IP for %s unchanged: accepted with or without an actor',
      async (action) => {
        const actor = objectId();
        await recordAudit(entry({ action, actor, ip: IP }));
        await recordAudit(entry({ action, actor: undefined, ip: '2001:db8::1' }));
        const stored = await AuditLog.find().sort({ _id: 1 }).lean();
        expect(stored.map((e) => e.ip)).toEqual([IP, '2001:db8::1']);
        expect(stored[0].actor.equals(actor)).toBe(true);
        expect(stored[1]).not.toHaveProperty('actor');
      },
    );

    it.each(AUDIT_SYSTEM_IP_ACTIONS)(
      'still refuses a missing, empty or non-IP ip for %s',
      async (action) => {
        for (const ip of [undefined, '', 'localhost', 'SYSTEM', ' system', 42]) {
          await expectRejected(entry({ action, actor: undefined, ip }), 'INVALID_IP');
        }
      },
    );
  });

  describe(`entityId sentinel '${AUDIT_UNKNOWN_ENTITY_ID}' (decision A3, refinement 2)`, () => {
    it('is accepted for a failed login with no account, storing no email or credential', async () => {
      await recordAudit({
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        entity: AUDIT_ENTITIES.USER,
        entityId: AUDIT_UNKNOWN_ENTITY_ID,
        ip: IP,
      });
      const stored = await AuditLog.findOne().lean();
      expect(stored).toMatchObject({ action: 'auth.login_failed', entityId: 'unknown' });
      expect(stored.actor).toBeUndefined();
      expect(stored.before).toBeUndefined();
      expect(stored.after).toBeUndefined();
    });

    it.each([
      ['another action', { action: AUDIT_ACTIONS.LOGIN_SUCCEEDED }],
      ['a session entity', { action: AUDIT_ACTIONS.LOGIN_FAILED, entity: AUDIT_ENTITIES.SESSION }],
      ['an actor', { action: AUDIT_ACTIONS.LOGIN_FAILED, actor: objectId() }],
    ])('is refused with %s', async (label, overrides) => {
      await expectRejected(
        entry({ entityId: AUDIT_UNKNOWN_ENTITY_ID, actor: undefined, ...overrides }),
        'SENTINEL_NOT_ALLOWED',
      );
    });

    it('a failed login for an existing account uses the real user id', async () => {
      const userId = objectId();
      await recordAudit({
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        entity: AUDIT_ENTITIES.USER,
        entityId: userId,
        ip: IP,
      });
      expect((await AuditLog.findOne().lean()).entityId).toBe(userId.toString());
    });
  });

  describe('transactions', () => {
    it('stores an entry when the transaction commits', async () => {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          await recordAudit(entry(), { session });
        });
      } finally {
        await session.endSession();
      }
      expect(await AuditLog.countDocuments()).toBe(1);
    });

    it('stores nothing when the transaction aborts', async () => {
      const session = await mongoose.startSession();
      try {
        session.startTransaction();
        await recordAudit(entry(), { session });
        await session.abortTransaction();
      } finally {
        await session.endSession();
      }
      expect(await AuditLog.countDocuments()).toBe(0);
    });
  });

  it('never stores the test secrets', async () => {
    await recordAudit(entry({ after: { standing: 'active' } }));
    await expect(recordAudit(entry({ after: { password: SECRET_PASSWORD } }))).rejects.toThrow(
      InvalidAuditEntryError,
    );
    const raw = JSON.stringify(await AuditLog.find().lean());
    expect(raw).not.toContain(SECRET_PASSWORD);
    expect(raw).not.toContain(SUBMITTED_EMAIL);
  });
});

describe('recordAuditBestEffort (refinement 3)', () => {
  it('writes the entry and logs nothing when the write succeeds', async () => {
    const { logger, lines } = captureLogger();
    const stored = await recordAuditBestEffort(entry(), { logger });
    expect(stored).not.toBeNull();
    expect(await AuditLog.countDocuments()).toBe(1);
    expect(lines).toHaveLength(0);
  });

  it('returns null instead of throwing, and logs only safe metadata, for a rejected entry', async () => {
    const { logger, lines } = captureLogger();
    const result = await recordAuditBestEffort(
      entry({
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        after: { email: SUBMITTED_EMAIL, password: SECRET_PASSWORD },
      }),
      { logger },
    );

    expect(result).toBeNull();
    expect(await AuditLog.countDocuments()).toBe(0);
    expect(lines).toHaveLength(1);
    const log = JSON.parse(lines[0]);
    expect(log).toMatchObject({
      level: 50,
      event: 'audit_write_failed',
      action: 'auth.login_failed',
      err: { name: 'InvalidAuditEntryError', reason: 'SENSITIVE_KEY' },
    });
    expect(lines[0]).not.toContain(SECRET_PASSWORD);
    expect(lines[0]).not.toContain(SUBMITTED_EMAIL);
    expect(lines[0]).not.toMatch(/"after"|"before"|"entityId"|"ip"/);
  });

  it('returns null and logs safely when the database write itself fails', async () => {
    const { logger, lines } = captureLogger();
    // A write with an already-ended session fails inside MongoDB's driver.
    const session = await mongoose.startSession();
    await session.endSession();
    const result = await recordAuditBestEffort(
      entry({
        action: AUDIT_ACTIONS.LOGIN_FAILED,
        entityId: AUDIT_UNKNOWN_ENTITY_ID,
        actor: undefined,
      }),
      { logger, session },
    );
    expect(result).toBeNull();
    expect(await AuditLog.countDocuments()).toBe(0);
    expect(lines).toHaveLength(1);
    const log = JSON.parse(lines[0]);
    expect(log).toMatchObject({ event: 'audit_write_failed', action: 'auth.login_failed' });
    expect(log.err.name).toEqual(expect.any(String));
    expect(lines[0]).not.toMatch(/unknown|203\.0\.113\.7/);
  });

  it('logs action "invalid" for an unknown action, never the supplied text', async () => {
    const { logger, lines } = captureLogger();
    await recordAuditBestEffort(entry({ action: `custom-${SUBMITTED_EMAIL}` }), { logger });
    expect(JSON.parse(lines[0]).action).toBe('invalid');
    expect(lines[0]).not.toContain(SUBMITTED_EMAIL);
  });
});

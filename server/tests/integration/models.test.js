import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTH_TOKEN_PURPOSE,
  PARTNER_TYPES,
  ROLES,
  SESSION_REVOKED_REASON,
  USER_STANDING,
} from '@annmitra/shared';
import { User } from '../../src/modules/users/user.model.js';
import { Session, USER_AGENT_MAX_LENGTH } from '../../src/modules/auth/session.model.js';
import { AuthToken } from '../../src/modules/auth/authToken.model.js';
import { AuditLog, AuditLogImmutableError } from '../../src/modules/audit/auditLog.model.js';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

let stopDatabase;

beforeAll(async () => {
  stopDatabase = await startTestDatabase('annmitra-models');
  // Build every index before asserting on them.
  await Promise.all([User.init(), Session.init(), AuthToken.init(), AuditLog.init()]);
});

afterAll(async () => {
  await stopDatabase?.();
});

beforeEach(async () => {
  await clearDatabase();
});

function userData(overrides = {}) {
  return {
    name: 'Asha Kaur',
    email: 'asha@example.org',
    phone: '+919876543210',
    passwordHash: '$2b$12$abcdefghijklmnopqrstuuJ8Fq1XoV8fJ1m6m6m6m6m6m6m6m6m6m',
    role: ROLES.DONOR,
    ...overrides,
  };
}

function sessionData(userId, overrides = {}) {
  const now = Date.now();
  return {
    user: userId,
    familyId: new mongoose.Types.ObjectId(),
    tokenHash: sha256(`refresh-${Math.random()}`),
    persistent: false,
    expiresAt: new Date(now + 7 * DAY_MS),
    absoluteExpiresAt: new Date(now + 30 * DAY_MS),
    userAgent: 'Mozilla/5.0',
    createdIp: '203.0.113.7',
    ...overrides,
  };
}

function auditData(overrides = {}) {
  return {
    action: 'login_success',
    entity: 'user',
    entityId: new mongoose.Types.ObjectId().toString(),
    ip: '203.0.113.7',
    ...overrides,
  };
}

/** Index key specs of a collection, with their unique and TTL options. */
async function indexesOf(Model) {
  const indexes = await Model.collection.indexes();
  return indexes
    .filter((index) => index.name !== '_id_')
    .map(({ key, unique, expireAfterSeconds }) => ({
      key,
      ...(unique ? { unique } : {}),
      ...(expireAfterSeconds !== undefined ? { expireAfterSeconds } : {}),
    }));
}

/** Validation error paths of a document, or [] when it is valid. */
async function invalidPaths(doc) {
  try {
    await doc.validate();
    return [];
  } catch (error) {
    return Object.keys(error.errors).sort();
  }
}

describe('indexes (PHASE-1 §6)', () => {
  it('User: email unique; role + standing; location; volunteer ID queue (PHASE-3 §4)', async () => {
    expect(await indexesOf(User)).toEqual(
      expect.arrayContaining([
        { key: { email: 1 }, unique: true },
        { key: { role: 1, standing: 1 } },
        { key: { location: '2dsphere' } },
        { key: { 'idVerification.status': 1, 'idVerification.submittedAt': 1 } },
      ]),
    );
    expect(await indexesOf(User)).toHaveLength(4);
  });

  it('Session: tokenHash unique; family; user; TTL on absoluteExpiresAt', async () => {
    const indexes = await indexesOf(Session);
    expect(indexes).toEqual(
      expect.arrayContaining([
        { key: { tokenHash: 1 }, unique: true },
        { key: { familyId: 1, rotatedAt: 1, revokedAt: 1 } },
        { key: { user: 1, revokedAt: 1 } },
        { key: { absoluteExpiresAt: 1 }, expireAfterSeconds: 0 },
      ]),
    );
    expect(indexes).toHaveLength(4);
  });

  it('AuthToken: tokenHash unique; TTL on expiresAt; user + purpose', async () => {
    const indexes = await indexesOf(AuthToken);
    expect(indexes).toEqual(
      expect.arrayContaining([
        { key: { tokenHash: 1 }, unique: true },
        { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
        { key: { user: 1, purpose: 1 } },
      ]),
    );
    expect(indexes).toHaveLength(3);
  });

  it('AuditLog: entity + entityId; actor; action + createdAt', async () => {
    const indexes = await indexesOf(AuditLog);
    expect(indexes).toEqual(
      expect.arrayContaining([
        { key: { entity: 1, entityId: 1 } },
        { key: { actor: 1 } },
        { key: { action: 1, createdAt: 1 } },
      ]),
    );
    expect(indexes).toHaveLength(3);
  });
});

describe('User', () => {
  it('applies defaults', async () => {
    const user = await User.create(userData());
    expect(user.language).toBe('en');
    expect(user.isEmailVerified).toBe(false);
    expect(user.standing).toBe(USER_STANDING.ACTIVE);
    expect(user.createdAt).toBeInstanceOf(Date);
  });

  it('stores the email normalised (NFKC, trim, lower-case), keeping dots and +tags', async () => {
    const user = await User.create(userData({ email: '  Ａsha.K+Food@Example.ORG ' }));
    expect(user.email).toBe('asha.k+food@example.org');
  });

  it('rejects a second account whose email differs only in case or spacing', async () => {
    await User.create(userData({ email: 'asha@example.org' }));
    await expect(User.create(userData({ email: ' ASHA@Example.org' }))).rejects.toMatchObject({
      code: 11000,
    });
  });

  it('allows the same phone number on two accounts (not unique, PHASE-1 D11)', async () => {
    await User.create(userData({ email: 'a@example.org' }));
    await expect(User.create(userData({ email: 'b@example.org' }))).resolves.toBeDefined();
  });

  it.each([
    ['email', { email: 'not-an-email' }],
    ['phone', { phone: '9876543210' }],
    ['phone', { phone: '+915876543210' }],
    ['role', { role: 'superuser' }],
    ['language', { language: 'fr' }],
    ['standing', { standing: 'banned' }],
    ['name', { name: '   ' }],
    ['name', { name: 'x'.repeat(101) }],
  ])('rejects an invalid %s', async (path, overrides) => {
    expect(await invalidPaths(new User(userData(overrides)))).toEqual([path]);
  });

  it('requires name, email, phone, passwordHash and role', async () => {
    expect(await invalidPaths(new User({}))).toEqual(
      ['email', 'name', 'passwordHash', 'phone', 'role'].sort(),
    );
  });

  it('requires partnerType exactly when the role is partner', async () => {
    expect(await invalidPaths(new User(userData({ role: ROLES.PARTNER })))).toEqual([
      'partnerType',
    ]);
    expect(
      await invalidPaths(
        new User(userData({ role: ROLES.PARTNER, partnerType: PARTNER_TYPES.COMPOST })),
      ),
    ).toEqual([]);
    expect(
      await invalidPaths(
        new User(userData({ role: ROLES.DONOR, partnerType: PARTNER_TYPES.COMPOST })),
      ),
    ).toEqual(['partnerType']);
    expect(
      await invalidPaths(new User(userData({ role: ROLES.PARTNER, partnerType: 'zoo' }))),
    ).toEqual(['partnerType']);
  });

  it('does not select passwordHash unless asked for', async () => {
    const { _id } = await User.create(userData());
    expect((await User.findById(_id)).passwordHash).toBeUndefined();
    expect((await User.findById(_id).select('+passwordHash')).passwordHash).toMatch(/^\$2b\$/);
  });

  it('toJSON returns exactly the PHASE-1 §5 user object, never passwordHash', async () => {
    const created = await User.create(
      userData({ role: ROLES.PARTNER, partnerType: PARTNER_TYPES.ANIMAL_SHELTER }),
    );
    // Even a document loaded with the hash does not expose it.
    const withHash = await User.findById(created._id).select('+passwordHash');
    const json = withHash.toJSON();

    expect(Object.keys(json).sort()).toEqual(
      [
        'email',
        'id',
        'isEmailVerified',
        'language',
        'name',
        'partnerType',
        'phone',
        'role',
        'standing',
      ].sort(),
    );
    expect(json.id).toBe(String(created._id));
    expect(json.partnerType).toBe(PARTNER_TYPES.ANIMAL_SHELTER);
    expect(JSON.stringify(withHash)).not.toMatch(/\$2b\$|passwordHash/);
  });

  it('toJSON gives partnerType null for non-partners', async () => {
    expect((await User.create(userData())).toJSON().partnerType).toBeNull();
  });
});

describe('Session', () => {
  let userId;
  beforeEach(async () => {
    userId = (await User.create(userData()))._id;
  });

  it('stores a valid session with lastUsedAt and timestamps set', async () => {
    const session = await Session.create(sessionData(userId));
    expect(session.lastUsedAt).toBeInstanceOf(Date);
    expect(session.createdAt).toBeInstanceOf(Date);
    expect(session.rotatedAt).toBeUndefined();
    expect(session.revokedAt).toBeUndefined();
  });

  it('rejects a duplicate tokenHash', async () => {
    const data = sessionData(userId);
    await Session.create(data);
    await expect(
      Session.create({ ...sessionData(userId), tokenHash: data.tokenHash }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it.each([
    ['a raw token', 'q0ZJxQbqvXr2yFzL9Ow1p6mYk3bC8dTn4hVsEaGiUu0'],
    ['upper-case hex', sha256('x').toUpperCase()],
    ['a short hash', 'abc123'],
  ])('rejects %s as tokenHash', async (label, tokenHash) => {
    expect(await invalidPaths(new Session(sessionData(userId, { tokenHash })))).toEqual([
      'tokenHash',
    ]);
  });

  it('requires every mandatory field', async () => {
    expect(await invalidPaths(new Session({}))).toEqual(
      [
        'absoluteExpiresAt',
        'createdIp',
        'expiresAt',
        'familyId',
        'persistent',
        'tokenHash',
        'user',
      ].sort(),
    );
  });

  it('rejects an unknown revokedReason and accepts every defined one', async () => {
    const revokedAt = new Date();
    expect(
      await invalidPaths(new Session(sessionData(userId, { revokedAt, revokedReason: 'bored' }))),
    ).toEqual(['revokedReason']);
    for (const revokedReason of Object.values(SESSION_REVOKED_REASON)) {
      expect(
        await invalidPaths(new Session(sessionData(userId, { revokedAt, revokedReason }))),
      ).toEqual([]);
    }
  });

  it('requires revokedAt and revokedReason together', async () => {
    expect(await invalidPaths(new Session(sessionData(userId, { revokedAt: new Date() })))).toEqual(
      ['revokedReason'],
    );
    expect(
      await invalidPaths(
        new Session(sessionData(userId, { revokedReason: SESSION_REVOKED_REASON.LOGOUT })),
      ),
    ).toEqual(['revokedReason']);
  });

  it('rejects expiresAt after absoluteExpiresAt', async () => {
    const absoluteExpiresAt = new Date(Date.now() + DAY_MS);
    const expiresAt = new Date(absoluteExpiresAt.getTime() + 1);
    expect(
      await invalidPaths(new Session(sessionData(userId, { expiresAt, absoluteExpiresAt }))),
    ).toEqual(['expiresAt']);
  });

  it('cuts an over-long user agent instead of failing', async () => {
    const session = await Session.create(sessionData(userId, { userAgent: 'U'.repeat(2000) }));
    expect(session.userAgent).toHaveLength(USER_AGENT_MAX_LENGTH);
  });

  it('toJSON never includes tokenHash', async () => {
    const session = await Session.create(sessionData(userId));
    const json = session.toJSON();
    expect(json).not.toHaveProperty('tokenHash');
    expect(json).not.toHaveProperty('_id');
    expect(json).not.toHaveProperty('__v');
    expect(json.id).toBe(String(session._id));
    expect(JSON.stringify(session)).not.toContain(session.tokenHash);
  });
});

describe('AuthToken', () => {
  let userId;
  beforeEach(async () => {
    userId = (await User.create(userData()))._id;
  });

  const tokenData = (overrides = {}) => ({
    user: userId,
    purpose: AUTH_TOKEN_PURPOSE.EMAIL_VERIFICATION,
    tokenHash: sha256(`verify-${Math.random()}`),
    expiresAt: new Date(Date.now() + DAY_MS),
    ...overrides,
  });

  it('stores both purposes', async () => {
    for (const purpose of Object.values(AUTH_TOKEN_PURPOSE)) {
      await expect(AuthToken.create(tokenData({ purpose }))).resolves.toBeDefined();
    }
  });

  it('rejects an unknown purpose, a raw token and missing fields', async () => {
    expect(await invalidPaths(new AuthToken(tokenData({ purpose: 'login' })))).toEqual(['purpose']);
    expect(await invalidPaths(new AuthToken(tokenData({ tokenHash: 'raw-token' })))).toEqual([
      'tokenHash',
    ]);
    expect(await invalidPaths(new AuthToken({}))).toEqual(
      ['expiresAt', 'purpose', 'tokenHash', 'user'].sort(),
    );
  });

  it('rejects a duplicate tokenHash', async () => {
    const data = tokenData();
    await AuthToken.create(data);
    await expect(AuthToken.create(tokenData({ tokenHash: data.tokenHash }))).rejects.toMatchObject({
      code: 11000,
    });
  });

  it('toJSON never includes tokenHash', async () => {
    const token = await AuthToken.create(tokenData());
    expect(token.toJSON()).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(token)).not.toContain(token.tokenHash);
  });
});

describe('AuditLog', () => {
  it('creates entries with createdAt and no updatedAt; actor is optional', async () => {
    const entry = await AuditLog.create(auditData());
    expect(entry.createdAt).toBeInstanceOf(Date);
    expect(entry.toObject()).not.toHaveProperty('updatedAt');
    expect(entry.actor).toBeUndefined();
  });

  it('requires action, entity, entityId and ip', async () => {
    expect(await invalidPaths(new AuditLog({}))).toEqual(
      ['action', 'entity', 'entityId', 'ip'].sort(),
    );
  });

  it('allows insertMany and insert-only bulkWrite', async () => {
    await AuditLog.insertMany([auditData(), auditData()]);
    await AuditLog.bulkWrite([{ insertOne: { document: auditData() } }]);
    expect(await AuditLog.countDocuments()).toBe(3);
  });

  describe('append-only guard', () => {
    let entry;
    let snapshot;

    beforeEach(async () => {
      entry = await AuditLog.create(auditData({ after: { standing: 'active' } }));
      snapshot = await AuditLog.collection.findOne({ _id: entry._id });
    });

    const filter = () => ({ _id: entry._id });
    const operations = {
      'Model.updateOne': () => AuditLog.updateOne(filter(), { action: 'x' }),
      'Model.updateMany': () => AuditLog.updateMany({}, { action: 'x' }),
      'Model.findOneAndUpdate': () => AuditLog.findOneAndUpdate(filter(), { action: 'x' }),
      'Model.findByIdAndUpdate': () => AuditLog.findByIdAndUpdate(entry._id, { action: 'x' }),
      'Model.replaceOne': () => AuditLog.replaceOne(filter(), auditData()),
      'Model.findOneAndReplace': () => AuditLog.findOneAndReplace(filter(), auditData()),
      'Model.deleteOne': () => AuditLog.deleteOne(filter()),
      'Model.deleteMany': () => AuditLog.deleteMany({}),
      'Model.findOneAndDelete': () => AuditLog.findOneAndDelete(filter()),
      'Model.findByIdAndDelete': () => AuditLog.findByIdAndDelete(entry._id),
      'Query chain updateOne': () => AuditLog.find(filter()).updateOne({}, { action: 'x' }),
      'document.save after a change': () => {
        entry.action = 'x';
        return entry.save();
      },
      'document.updateOne': () => entry.updateOne({ action: 'x' }),
      'document.deleteOne': () => entry.deleteOne(),
      'bulkWrite updateOne': () =>
        AuditLog.bulkWrite([{ updateOne: { filter: filter(), update: { action: 'x' } } }]),
      'bulkWrite deleteOne': () => AuditLog.bulkWrite([{ deleteOne: { filter: filter() } }]),
      'bulkWrite replaceOne': () =>
        AuditLog.bulkWrite([{ replaceOne: { filter: filter(), replacement: auditData() } }]),
      'bulkWrite mixing an insert and a delete': () =>
        AuditLog.bulkWrite([
          { insertOne: { document: auditData() } },
          { deleteMany: { filter: {} } },
        ]),
    };

    it.each(Object.keys(operations))('%s throws and changes nothing', async (name) => {
      await expect(operations[name]()).rejects.toBeInstanceOf(AuditLogImmutableError);
      expect(await AuditLog.collection.findOne({ _id: entry._id })).toEqual(snapshot);
      expect(await AuditLog.countDocuments()).toBe(1);
    });
  });
});

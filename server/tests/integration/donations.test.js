import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import http from 'node:http';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import {
  ALLERGENS,
  DONATION_LIMITS,
  DONATION_VALIDATION_CODES as CODES,
  INGREDIENT_FLAGS,
} from '@annmitra/shared';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { signIn } from '../helpers/phase3.js';
import { createMemoryStorage } from '../../src/config/storage.js';
import { Donation } from '../../src/modules/donations/donation.model.js';
import { USE_BY_CUTOFF } from '../../src/modules/donations/donation.domain.js';
import { createDonationService } from '../../src/modules/donations/donation.service.js';
import {
  UPLOAD_DEADLINE_MS,
  admitPost,
  createDonationRouter,
  endAdmissionOnError,
  uploadDeadline,
} from '../../src/modules/donations/donation.routes.js';
import { createPhotoSlots } from '../../src/modules/donations/photoSlots.js';
import { createRateLimiters } from '../../src/middlewares/rateLimits.js';
import { createExpireOne } from '../../src/modules/donations/expireOne.js';
import { createExpiryRunner } from '../../src/modules/donations/expiryRunner.js';
import { findOrphanPhotos } from '../../src/modules/donations/orphanPhotos.js';
import { recordAudit } from '../../src/modules/audit/audit.service.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { Organization } from '../../src/modules/organizations/organization.model.js';

/*
 * Donations API (PHASE-4 §6) through the test-only `mountApiV1` hook: the routes are not
 * mounted in `app.js`. Rules and the declaration version are in-process fixtures; the photo
 * processor is a test double (re-encoding needs `sharp`, not approved). No real rule, text or
 * cut-off policy is chosen here: both policies are exercised.
 */

const NOW = new Date('2026-12-21T06:00:00.000Z'); // 11:30 IST
const FIXTURE_VERSION = 'test-fixture-v1';
const FIXTURE_DECLARATIONS = Object.freeze({ [FIXTURE_VERSION]: 'Fixture text (tests only).' });
const bindingCitation = {
  source: 'Fixture regulation',
  provision: 'Reg 1',
  publishedOn: '2020-01-01',
  url: 'https://example.org/fixture.pdf',
  binding: true,
};
const fixtureRule = {
  _id: new mongoose.Types.ObjectId(),
  category: 'packaged_sealed',
  storage: 'room_temperature',
  basis: 'label_use_by_date',
  version: 1,
  active: true,
  citations: [bindingCitation],
};

function png(width = 4, height = 4) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

const auditLog = [];
let auditFails = false;
async function testAudit(entry, { session }) {
  if (!session?.inTransaction()) throw new Error('audit must run inside the transaction');
  if (auditFails) throw new Error('audit failure');
  auditLog.push(entry);
}

let storage;
let rules;
let failPutAt;
/** Failure switches for the photo pipeline fakes (reset before each test). */
const fail = { process: false, remove: false, get: false };
/** Photos being processed at once, and the most seen (the service must process one at a time). */
const processing = { active: 0, max: 0 };
/** When set, the fake processor waits for it before each photo (C1 tests). */
let holdProcessing;
/** When set, the photo store waits for it before each put (C1 tests). */
let holdPut;
let putCalls = 0;
const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };

function build({
  cutoff = USE_BY_CUTOFF,
  declarations = FIXTURE_DECLARATIONS,
  pilot = {},
  photoSlots,
  uploadLimiter,
  uploadDeadlineMs,
  withRouterLogger = true,
  // The service's audit writer; the real `recordAudit` only for the D17 race test.
  audit = testAudit,
} = {}) {
  // `null` means the real, empty shared map (no injection).
  storage = createMemoryStorage();
  const photoStore = {
    put: async (file) => {
      putCalls += 1;
      if (holdPut) await holdPut;
      if (failPutAt !== undefined && storage.files.size === failPutAt) {
        throw new Error('storage down');
      }
      return storage.put(file);
    },
    get: async (key) => {
      if (fail.get) throw new Error(`storage down at /var/secret/${key}`);
      return storage.get(key);
    },
    remove: async (key) => {
      if (fail.remove) throw new Error(`cannot remove /var/secret/${key}`);
      return storage.remove(key);
    },
  };
  const donations = createDonationService({
    audit,
    photoStore,
    processPhoto: async ({ buffer, mimeType, width, height }) => {
      processing.active += 1;
      processing.max = Math.max(processing.max, processing.active);
      if (holdProcessing) await holdProcessing;
      await new Promise((resolve) => setImmediate(resolve)); // let parallel calls overlap
      processing.active -= 1;
      if (fail.process) throw new Error('libvips: corrupt header at /tmp/upload-123');
      return {
        buffer: Buffer.concat([Buffer.from('processed:'), buffer]),
        mimeType,
        extension: mimeType === 'image/png' ? 'png' : 'jpg',
        width,
        height,
      };
    },
    activeRules: async () => rules,
    useByCutoff: cutoff,
    getPilot: async () => pilot,
    declarationVersions: declarations ?? undefined,
    nodeEnv: 'test',
    now: () => NOW,
    photoSlots,
    logger,
  });
  const { app } = buildTestApp({
    mountApiV1: (router, { authenticate }) => {
      router.use(
        '/donations',
        createDonationRouter({
          authenticate,
          donations,
          photoSlots,
          uploadLimiter,
          uploadDeadlineMs,
          ...(withRouterLogger ? { logger } : {}),
          now: () => NOW,
        }),
      );
    },
  });
  return { app, donations };
}

const at = (iso) => new Date(iso).toISOString();
function payload(overrides = {}) {
  return {
    items: [
      {
        name: 'Biscuit packets',
        category: 'packaged_sealed',
        diet: 'veg',
        quantity: { value: 10, unit: 'packets' },
        allergens: { status: 'declared', items: ['gluten_cereals'] },
        ingredientFlags: {},
        packaged: {
          useBy: '2026-12-24',
          labelStorage: 'room_temperature',
          batchNumber: 'B12',
          unopened: true,
          storedAsLabelled: true,
        },
      },
    ],
    servings: 10,
    estKg: 2,
    storage: 'room_temperature',
    safeUntil: at('2026-12-22T12:00:00Z'),
    pickupWindow: { start: at('2026-12-21T08:00:00Z'), end: at('2026-12-21T12:00:00Z') },
    location: { lat: 30.6845, lng: 76.6654 },
    address: { line1: 'CEC Landran', city: 'Mohali', state: 'Punjab', postalCode: '140307' },
    declaration: { accepted: true, version: FIXTURE_VERSION },
    ...overrides,
  };
}

function post(app, token, { data = payload(), photos = [png()], key } = {}) {
  let req = request(app).post('/api/v1/donations').set('Authorization', `Bearer ${token}`);
  if (key !== undefined) req = req.set('Idempotency-Key', key);
  req = req.field('data', typeof data === 'string' ? data : JSON.stringify(data));
  photos.forEach((p, i) => {
    req = req.attach('photos', p, `p${i}.png`);
  });
  return req;
}
const get = (app, token, path) =>
  request(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
const cancel = (app, token, id, body = {}) =>
  request(app)
    .post(`/api/v1/donations/${id}/cancel`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
const codesOf = (res) => (res.body.error?.details ?? []).map((d) => `${d.path}:${d.code}`);

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-donations');
});
afterAll(() => stop());
beforeEach(async () => {
  await clearDatabase();
  await Donation.createIndexes();
  auditLog.length = 0;
  auditFails = false;
  failPutAt = undefined;
  Object.assign(fail, { process: false, remove: false, get: false });
  Object.assign(processing, { active: 0, max: 0 });
  holdProcessing = undefined;
  holdPut = undefined;
  putCalls = 0;
  rules = [fixtureRule];
  logger.error.mockClear();
  logger.warn.mockClear();
});

describe('POST /donations', () => {
  it('processes a donation’s photos one at a time, in order (bounded decoding memory)', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const photos = [png(4, 4), png(5, 5), png(6, 6), png(7, 7)]; // distinct bytes
    const res = await post(app, token, { photos });
    expect(res.status).toBe(201);
    expect(processing.max).toBe(1);
    const [doc] = await Donation.find().lean();
    expect(doc.photos).toHaveLength(4);
    // Stored in the order sent: each stored file is the processed copy of the matching photo.
    for (const [i, photo] of doc.photos.entries()) {
      expect(storage.files.get(photo.storageKey)).toEqual(
        Buffer.concat([Buffer.from('processed:'), photos[i]]),
      );
    }
  });

  it('creates a listed donation, stores processed photos privately, and audits it', async () => {
    const { app } = build();
    const { token, user } = await signIn(app);
    const res = await post(app, token);
    expect(res.status).toBe(201);
    expect(res.body.donation).toMatchObject({ status: 'listed', storage: 'room_temperature' });
    expect(res.body.donation.location).toEqual({ lat: 30.6845, lng: 76.6654 });
    expect(JSON.stringify(res.body)).not.toMatch(/storageKey|processed:|"url"/);
    const stored = await Donation.findById(res.body.donation.id).lean();
    expect(String(stored.donor)).toBe(String(user._id));
    expect(stored.declaration.acceptedAt.toISOString()).toBe(NOW.toISOString());
    expect(stored.safetyCheck.rules).toHaveLength(1);
    expect(storage.files.size).toBe(1);
    const [bytes] = storage.files.values();
    expect(bytes.subarray(0, 10).toString()).toBe('processed:');
    expect(auditLog).toHaveLength(1);
    expect(auditLog[0]).toMatchObject({ action: 'donation.created', entity: 'donation' });
    expect(JSON.stringify(auditLog[0])).not.toMatch(/CEC Landran|Biscuit|storageKey/);
  });

  it.each([
    [
      'an inactive rule',
      () => [{ ...fixtureRule, active: false }],
      payload(),
      'SAFETY_RULE_MISSING',
    ],
    [
      'a rule without a binding citation',
      () => [{ ...fixtureRule, citations: [{ ...bindingCitation, binding: false }] }],
      payload(),
      'SAFETY_RULE_MISSING',
    ],
    [
      'a rule for another storage',
      () => [{ ...fixtureRule, storage: 'refrigerated' }],
      payload(),
      'SAFETY_RULE_MISSING',
    ],
    [
      'a Use-by date already passed (IST)',
      null,
      payload({
        items: [
          {
            ...payload().items[0],
            packaged: { ...payload().items[0].packaged, useBy: '2026-12-21' },
          },
        ],
      }),
      'USE_BY_DATE_PASSED',
    ],
    [
      'a label storage that does not match',
      null,
      payload({
        items: [
          {
            ...payload().items[0],
            packaged: { ...payload().items[0].packaged, labelStorage: 'refrigerated' },
          },
        ],
      }),
      'PACKAGE_STORAGE_MISMATCH',
    ],
    [
      'an opened package',
      null,
      payload({
        items: [
          { ...payload().items[0], packaged: { ...payload().items[0].packaged, unopened: false } },
        ],
      }),
      'PACKAGE_CONFIRMATION_REQUIRED',
    ],
    [
      'Best Before only, no Use-by date',
      null,
      payload({
        items: [
          {
            ...payload().items[0],
            packaged: {
              ...payload().items[0].packaged,
              useBy: undefined,
              bestBefore: '2026-12-30',
            },
          },
        ],
      }),
      'USE_BY_DATE_REQUIRED',
    ],
  ])(
    'refuses %s with exactly that code, storing and auditing nothing',
    async (_l, ruleSet, data, code) => {
      if (ruleSet) rules = ruleSet();
      const { app } = build();
      const { token } = await signIn(app);
      const res = await post(app, token, { data });
      expect(res.status).toBe(400);
      expect(codesOf(res).map((c) => c.split(':')[1])).toEqual([code]);
      expect(await Donation.countDocuments()).toBe(0);
      expect(storage.files.size).toBe(0);
      expect(auditLog).toHaveLength(0);
    },
  );

  it('fails closed with no active rule (the production state)', async () => {
    rules = [];
    const { app } = build();
    const { token } = await signIn(app);
    const res = await post(app, token);
    expect(res.status).toBe(400);
    expect(codesOf(res)).toEqual(['items:SAFETY_RULE_MISSING']); // before admission, body unread
    expect(storage.files.size).toBe(0);
    expect(await Donation.countDocuments()).toBe(0);
  });

  it('with the real declaration map: 2026-12-v1 is accepted and stored on the listing', async () => {
    const { app } = build({ declarations: null });
    const { token } = await signIn(app);
    const data = payload();
    data.declaration = { accepted: true, version: '2026-12-v1' };
    const res = await post(app, token, { data });
    expect(res.status).toBe(201);
    const doc = await Donation.findById(res.body.donation.id).lean();
    expect(doc.declaration.version).toBe('2026-12-v1');
    expect(doc.declaration.acceptedAt.toISOString()).toBe(NOW.toISOString());
  });

  it.each([
    ['a missing version', { accepted: true }, 'declaration.version:DECLARATION_VERSION_INVALID'],
    [
      'an empty version',
      { accepted: true, version: '' },
      'declaration.version:DECLARATION_VERSION_INVALID',
    ],
    [
      'an unknown version',
      { accepted: true, version: '2026-12-v2' },
      'declaration.version:DECLARATION_VERSION_INVALID',
    ],
    [
      'a test-fixture version',
      { accepted: true, version: FIXTURE_VERSION },
      'declaration.version:DECLARATION_VERSION_INVALID',
    ],
    [
      'a non-string version',
      { accepted: true, version: 1 },
      'declaration.version:DECLARATION_VERSION_INVALID',
    ],
    [
      'the current version not accepted',
      { accepted: false, version: '2026-12-v1' },
      'declaration.accepted:DECLARATION_REQUIRED',
    ],
    ['no declaration at all', undefined, 'declaration:DECLARATION_REQUIRED'],
  ])('with the real declaration map: refuses %s, storing nothing', async (_, declaration, code) => {
    const { app } = build({ declarations: null });
    const { token } = await signIn(app);
    const data = payload();
    if (declaration === undefined) delete data.declaration;
    else data.declaration = declaration;
    const res = await post(app, token, { data });
    expect(res.status).toBe(400);
    expect(codesOf(res)).toEqual([code]);
    expect(await Donation.countDocuments()).toBe(0);
    expect(storage.files.size).toBe(0);
  });

  it('refuses injected declaration versions in production', () => {
    expect(() =>
      createDonationService({
        audit: testAudit,
        photoStore: createMemoryStorage(),
        processPhoto: async () => ({}),
        activeRules: async () => [],
        useByCutoff: 'start_of_day',
        declarationVersions: FIXTURE_DECLARATIONS,
        nodeEnv: 'production',
        logger,
      }),
    ).toThrow(/production/);
  });

  it('requires an explicit cut-off policy (no default in the service)', () => {
    expect(() =>
      createDonationService({
        audit: testAudit,
        photoStore: createMemoryStorage(),
        processPhoto: async () => ({}),
        activeRules: async () => [],
        logger,
      }),
    ).toThrow(/cut-off/);
  });

  it.each([
    ['start_of_day', '2026-12-24T00:00:00+05:30', 201],
    ['start_of_day', '2026-12-24T00:00:01+05:30', 400],
    ['end_of_day', '2026-12-24T00:00:01+05:30', 201],
    ['end_of_day', '2026-12-25T00:00:01+05:30', 400],
  ])(
    'applies the injected %s policy at the IST Use-by boundary (%s → %i)',
    async (cutoff, safeUntil, status) => {
      const { app } = build({ cutoff });
      const { token } = await signIn(app);
      const res = await post(app, token, {
        data: payload({
          safeUntil: at(safeUntil),
          pickupWindow: { start: at('2026-12-21T08:00:00Z'), end: at('2026-12-21T12:00:00Z') },
        }),
      });
      expect(res.status).toBe(status);
    },
  );

  it.each([
    ['status', { status: 'expired' }],
    ['donor', { donor: new mongoose.Types.ObjectId().toString() }],
    ['safetyCheck', { safetyCheck: { rules: [] } }],
    ['__proto__', JSON.parse('{"__proto__": {"status": "expired"}}')],
  ])('ignores a client-sent %s and stores server values (mass assignment)', async (_, extra) => {
    const { app } = build();
    const { token, user } = await signIn(app);
    const res = await post(app, token, { data: payload(extra) });
    expect(res.status).toBe(201);
    const stored = await Donation.findById(res.body.donation.id).lean();
    expect(stored.status).toBe('listed');
    expect(String(stored.donor)).toBe(String(user._id));
    expect(stored.safetyCheck.rules).toHaveLength(1);
  });

  it('ignores a client-sent declaration.acceptedAt and records server time', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const data = payload();
    data.declaration.acceptedAt = '2020-01-01T00:00:00Z';
    const res = await post(app, token, { data });
    const stored = await Donation.findById(res.body.donation.id).lean();
    expect(stored.declaration.acceptedAt.toISOString()).toBe(NOW.toISOString());
  });
  it.each([
    ['no photos', [], 'photos:PHOTOS_REQUIRED'],
    [
      'a GIF renamed .png',
      [Buffer.from('GIF89a' + '\0'.repeat(40))],
      'photos.0:FILE_TYPE_NOT_ALLOWED',
    ],
    ['a 100 MP PNG header', [png(10_000, 10_000)], 'photos.0:IMAGE_INVALID'],
  ])('refuses %s and stores nothing', async (_, photos, code) => {
    const { app } = build();
    const { token } = await signIn(app);
    const res = await post(app, token, { photos });
    expect(codesOf(res)).toContain(code);
    expect(storage.files.size).toBe(0);
  });

  it('refuses a fifth photo with PHOTO_LIMIT', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const res = await post(app, token, { photos: [png(), png(), png(), png(), png()] });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PHOTO_LIMIT');
  });

  it.each([
    [
      'a file under another field name',
      (r) => r.field('data', JSON.stringify(payload())).attach('photo', png(), 'p.png'),
      'PHOTO_LIMIT',
    ],
    [
      'an extra text field',
      (r) =>
        r
          .field('data', JSON.stringify(payload()))
          .field('status', 'listed')
          .attach('photos', png(), 'p.png'),
      'VALIDATION_ERROR',
    ],
    ['a JSON body instead of multipart', (r) => r.send(payload()), 'VALIDATION_ERROR'],
  ])('refuses %s, storing and recording nothing', async (_, build_, code) => {
    const { app } = build();
    const { token } = await signIn(app);
    const res = await build_(
      request(app).post('/api/v1/donations').set('Authorization', `Bearer ${token}`),
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
    expect(await Donation.countDocuments()).toBe(0);
    expect(storage.files.size).toBe(0);
  });

  it('refuses a photo over 5 MiB with FILE_TOO_LARGE', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const big = Buffer.concat([png(), Buffer.alloc(5 * 1024 * 1024)]);
    const res = await post(app, token, { photos: [big] });
    expect(res.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('accepts a large valid listing (20 items, Hindi text) that the old 16 KiB limit refused', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [base] = payload().items;
    const item = (i) => ({
      ...base,
      name: `${'बिस्कुट पैकेट '.repeat(5)}${i}`.slice(0, DONATION_LIMITS.itemNameMax),
      allergens: { status: 'declared', items: [...ALLERGENS] },
      ingredientFlags: Object.fromEntries(INGREDIENT_FLAGS.map((flag) => [flag, 'unknown'])),
      packaged: { ...base.packaged, batchNumber: 'B'.repeat(DONATION_LIMITS.batchNumberMax) },
    });
    const data = payload({
      items: Array.from({ length: DONATION_LIMITS.itemsMax }, (_, i) => item(i)),
      notes: 'कृपया पीछे के गेट से लें। '.repeat(30).slice(0, DONATION_LIMITS.notesMax).trim(),
    });
    const size = Buffer.byteLength(JSON.stringify(data));
    expect(size).toBeGreaterThan(16 * 1024);
    expect(size).toBeLessThanOrEqual(DONATION_LIMITS.dataMaxBytes);
    const res = await post(app, token, { data });
    expect(res.status).toBe(201);
    expect(res.body.donation.items).toHaveLength(DONATION_LIMITS.itemsMax);
    expect(res.body.donation.notes).toBe(data.notes);
  });

  it('refuses a data part over the limit with DATA_TOO_LARGE on data, storing nothing', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const data = JSON.stringify(payload({ notes: 'a'.repeat(DONATION_LIMITS.dataMaxBytes) }));
    const res = await post(app, token, { data });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(codesOf(res)).toEqual([`data:${CODES.DATA_TOO_LARGE}`]);
    expect(await Donation.countDocuments()).toBe(0);
    expect(storage.files.size).toBe(0);
  });

  it('reads a data part of exactly the limit; only the schema refuses it', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const json = JSON.stringify(payload({ notes: '' }));
    const data = json.replace(
      '"notes":""',
      `"notes":"${'a'.repeat(DONATION_LIMITS.dataMaxBytes - json.length)}"`,
    );
    expect(Buffer.byteLength(data)).toBe(DONATION_LIMITS.dataMaxBytes);
    const res = await post(app, token, { data });
    expect(res.status).toBe(400);
    expect(codesOf(res)).toEqual(['notes:TEXT_INVALID']);
  });

  it('refuses malformed JSON and extra multipart fields', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    expect((await post(app, token, { data: '{not json' })).status).toBe(400);
    const res = await request(app)
      .post('/api/v1/donations')
      .set('Authorization', `Bearer ${token}`)
      .field('data', JSON.stringify(payload()))
      .field('status', 'listed')
      .attach('photos', png(), 'a.png');
    expect(res.status).toBe(400);
  });

  it('removes already stored photos when storage fails part-way', async () => {
    failPutAt = 1;
    const { app } = build();
    const { token } = await signIn(app);
    const res = await post(app, token, { photos: [png(), png(), png()] });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('STORAGE_UNAVAILABLE');
    expect(storage.files.size).toBe(0);
    expect(await Donation.countDocuments()).toBe(0);
  });

  it('rolls back and removes photos when the audit write fails', async () => {
    auditFails = true;
    const { app } = build();
    const { token } = await signIn(app);
    const res = await post(app, token, { photos: [png(), png()] });
    expect(res.status).toBe(500);
    expect(await Donation.countDocuments()).toBe(0);
    expect(storage.files.size).toBe(0);
  });

  it('is idempotent with an Idempotency-Key, including concurrent retries', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const key = 'retry-key-0001';
    const [a, b] = await Promise.all([post(app, token, { key }), post(app, token, { key })]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.donation.id).toBe(b.body.donation.id);
    expect(await Donation.countDocuments()).toBe(1);
    expect(storage.files.size).toBe(1);
    expect(auditLog).toHaveLength(1);
    const again = await post(app, token, { key });
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
  });

  it('scopes idempotency keys to the donor', async () => {
    const { app } = build();
    const a = await signIn(app);
    const b = await signIn(app);
    const key = 'shared-key-0001';
    expect((await post(app, a.token, { key })).status).toBe(201);
    expect((await post(app, b.token, { key })).status).toBe(201);
  });

  it('refuses a reused Idempotency-Key with different data or photos, storing nothing', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const key = 'reuse-key-0001';
    const first = await post(app, token, { key });
    expect(first.status).toBe(201);
    expect(first.body.donation).not.toHaveProperty('idempotencyFingerprint');
    const changedData = await post(app, token, { key, data: payload({ servings: 11 }) });
    expect([changedData.status, changedData.body.error.code]).toEqual([
      409,
      'IDEMPOTENCY_KEY_REUSED',
    ]);
    const changedPhoto = await post(app, token, { key, photos: [png(5, 5)] });
    expect([changedPhoto.status, changedPhoto.body.error.code]).toEqual([
      409,
      'IDEMPOTENCY_KEY_REUSED',
    ]);
    const extraPhoto = await post(app, token, { key, photos: [png(), png()] });
    expect(extraPhoto.status).toBe(409);
    expect(await Donation.countDocuments()).toBe(1);
    expect(storage.files.size).toBe(1);
    expect(auditLog).toHaveLength(1);
    const same = await post(app, token, { key });
    expect([same.status, same.body.donation.id]).toEqual([200, first.body.donation.id]);
  });

  it('replays the same data re-serialised in another key order (no false 409)', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const key = 'order-key-0001';
    const first = await post(app, token, { key });
    const reordered = Object.fromEntries(Object.entries(payload()).reverse());
    const again = await post(app, token, { key, data: reordered });
    expect([again.status, again.body.donation.id]).toEqual([200, first.body.donation.id]);
    expect(await Donation.countDocuments()).toBe(1);
  });
  it('refuses concurrent requests that reuse one key with different data: one listing', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const key = 'race-key-0001';
    const results = await Promise.all([
      post(app, token, { key }),
      post(app, token, { key, data: payload({ servings: 12 }) }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await Donation.countDocuments()).toBe(1);
    expect(storage.files.size).toBe(1);
    expect(auditLog).toHaveLength(1);
  });

  it('refuses a malformed Idempotency-Key', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    expect((await post(app, token, { key: 'bad key!' })).status).toBe(400);
  });

  it.each([
    ['an NGO', { role: 'ngo' }, 403, 'FORBIDDEN'],
    ['an admin', { role: 'admin' }, 403, 'FORBIDDEN'],
    ['an unverified email', { isEmailVerified: false }, 403, 'EMAIL_NOT_VERIFIED'],
  ])('refuses %s', async (_, overrides, status, code) => {
    const { app } = build();
    const { token } = await signIn(app, overrides);
    const res = await post(app, token);
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
  });

  it('refuses a donor whose linked food business is not verified, and allows it once verified', async () => {
    const { app } = build();
    const { token, user } = await signIn(app);
    const org = await Organization.collection.insertOne({
      name: 'Fixture Kitchen',
      type: 'food_business',
      owner: user._id,
      verification: { status: 'pending' },
    });
    await mongoose.model('User').updateOne({ _id: user._id }, { organization: org.insertedId });
    const refused = await post(app, token);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('ORGANIZATION_NOT_VERIFIED');
    await Organization.collection.updateOne(
      { _id: org.insertedId },
      { $set: { 'verification.status': 'verified' } },
    );
    const ok = await post(app, token);
    expect(ok.status).toBe(201);
    const stored = await Donation.findById(ok.body.donation.id).lean();
    expect(String(stored.donorOrganization)).toBe(String(org.insertedId));
  });

  it('enforces the pilot radius only when both settings are set', async () => {
    const far = { center: { lat: 28.61, lng: 77.21 }, serviceRadiusKm: 10 };
    const { app } = build({ pilot: far });
    const { token } = await signIn(app);
    expect(codesOf(await post(app, token))).toEqual(['location:OUTSIDE_SERVICE_AREA']);
    const { app: open } = build({ pilot: { center: far.center } });
    const second = await signIn(open);
    expect((await post(open, second.token)).status).toBe(201);
  });
});

describe('reading and cancelling', () => {
  async function posted(app) {
    const donor = await signIn(app);
    const res = await post(app, donor.token);
    return { donor, id: res.body.donation.id };
  }

  it('lets the owner and an admin read; another donor and an NGO get 404 / 403', async () => {
    const { app } = build();
    const { donor, id } = await posted(app);
    const other = await signIn(app);
    const admin = await signIn(app, { role: 'admin' });
    const ngo = await signIn(app, { role: 'ngo' });
    expect((await get(app, donor.token, `/donations/${id}`)).status).toBe(200);
    expect((await get(app, admin.token, `/donations/${id}`)).status).toBe(200);
    expect((await get(app, other.token, `/donations/${id}`)).status).toBe(404);
    expect((await get(app, ngo.token, `/donations/${id}`)).status).toBe(403);
    expect((await get(app, donor.token, '/donations/not-an-id')).status).toBe(404);
  });

  it('serves photos only to the owner or an admin, with no-store and nosniff', async () => {
    const { app } = build();
    const { donor, id } = await posted(app);
    const { photos } = (await get(app, donor.token, `/donations/${id}`)).body.donation;
    const path = `/donations/${id}/photos/${photos[0].id}`;
    const res = await get(app, donor.token, path);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const other = await signIn(app);
    expect((await get(app, other.token, path)).status).toBe(404);
    expect(
      (await get(app, donor.token, `/donations/${id}/photos/${new mongoose.Types.ObjectId()}`))
        .status,
    ).toBe(404);
  });

  it('lists only the caller’s donations, paginated and filtered', async () => {
    const { app } = build();
    const { donor } = await posted(app);
    await post(app, donor.token);
    await posted(app); // another donor's
    const res = await get(app, donor.token, '/donations/mine');
    expect(res.body).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    expect(res.body.items).toHaveLength(2);
    expect((await get(app, donor.token, '/donations/mine?status=cancelled')).body.total).toBe(0);
  });

  it.each([
    ['status[$ne]=x', 'VALIDATION_ERROR'],
    ['sort=-donor', 'VALIDATION_ERROR'],
    ['status=open', 'STATUS_INVALID'],
    ['page=0', 'PAGE_INVALID'],
    ['page=-1', 'PAGE_INVALID'],
    ['page=1e9', 'PAGE_INVALID'],
  ])('refuses ?%s', async (query, code) => {
    const { app } = build();
    const { token } = await signIn(app);
    const res = await get(app, token, `/donations/mine?${query}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
  });

  it('cancels once, audits it, and refuses a second cancel with 409', async () => {
    const { app } = build();
    const { donor, id } = await posted(app);
    const res = await cancel(app, donor.token, id, { reason: ' changed plans ' });
    expect(res.status).toBe(200);
    expect(res.body.donation.status).toBe('cancelled');
    expect((await Donation.findById(id).lean()).cancelReason).toBe('changed plans');
    expect(auditLog.map((e) => e.action)).toEqual(['donation.created', 'donation.cancelled']);
    expect(JSON.stringify(auditLog[1])).not.toContain('changed plans');
    const again = await cancel(app, donor.token, id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('DONATION_STATE_CONFLICT');
  });

  it('lets exactly one of two concurrent cancels win', async () => {
    const { app } = build();
    const { donor, id } = await posted(app);
    const results = await Promise.all([cancel(app, donor.token, id), cancel(app, donor.token, id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(auditLog.filter((e) => e.action === 'donation.cancelled')).toHaveLength(1);
  });

  it('refuses a cancel on an already expired listing (expiry and cancel race)', async () => {
    const { app } = build();
    const { donor, id } = await posted(app);
    await Donation.updateOne({ _id: id }, { status: 'expired', expiredAt: NOW });
    expect((await cancel(app, donor.token, id)).status).toBe(409);
  });

  it('hides another donor’s donation and refuses an admin cancel', async () => {
    const { app } = build();
    const { id } = await posted(app);
    const other = await signIn(app);
    const admin = await signIn(app, { role: 'admin' });
    expect((await cancel(app, other.token, id)).status).toBe(404);
    expect((await cancel(app, admin.token, id)).status).toBe(403);
    expect((await Donation.findById(id).lean()).status).toBe('listed');
  });

  it('refuses unknown cancel fields and an overlong reason', async () => {
    const { app } = build();
    const { donor, id } = await posted(app);
    expect((await cancel(app, donor.token, id, { status: 'listed' })).status).toBe(400);
    expect((await cancel(app, donor.token, id, { reason: 'x'.repeat(501) })).status).toBe(400);
  });
});

describe('model invariants and the expiry read side', () => {
  it('refuses invalid stored states through Mongoose', async () => {
    const doc = new Donation({ status: 'eaten' });
    const error = doc.validateSync();
    expect(Object.keys(error.errors)).toEqual(expect.arrayContaining(['status', 'donor']));
  });

  it('finds only listed donations past safeUntil, oldest first', async () => {
    const { app, donations } = build();
    const { token } = await signIn(app);
    const a = (await post(app, token)).body.donation.id;
    const b = (await post(app, token)).body.donation.id;
    await Donation.updateOne({ _id: a }, { safeUntil: new Date('2026-12-21T05:00:00Z') });
    await Donation.updateOne(
      { _id: b },
      { safeUntil: new Date('2026-12-21T04:00:00Z'), status: 'cancelled' },
    );
    const due = await donations.findDueForExpiry(NOW, 10);
    expect(due.map((d) => String(d._id))).toEqual([a]);
  });

  it('has the documented indexes', async () => {
    const names = (await Donation.collection.indexes()).map((i) => i.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'location_2dsphere',
        'status_1_safeUntil_1',
        'donor_1_createdAt_-1',
        'one_donation_per_idempotency_key',
      ]),
    );
  });
});

describe('regression and edge cases (Phase 4 review)', () => {
  it('refuses a suspended donor with ACCOUNT_SUSPENDED and stores nothing', async () => {
    const { app } = build();
    const { token, user } = await signIn(app);
    await mongoose.model('User').updateOne({ _id: user._id }, { standing: 'suspended' });
    const res = await post(app, token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(await Donation.countDocuments()).toBe(0);
    expect(storage.files.size).toBe(0);
  });

  it('lets an individual donor without an organisation post', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    expect((await post(app, token)).status).toBe(201);
  });

  it.each([
    [
      'HEIC renamed .png',
      Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'binary'),
      'PHOTO_HEIC_NOT_SUPPORTED',
    ],
    ['PDF renamed .png', Buffer.from('%PDF-1.4\n%%EOF'), 'FILE_TYPE_NOT_ALLOWED'],
    [
      'SVG renamed .png',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      'FILE_TYPE_NOT_ALLOWED',
    ],
    ['100 MP PNG header (pixel bomb)', png(10000, 10000), 'IMAGE_INVALID'],
  ])('refuses %s before processing and stores nothing', async (_, buffer, code) => {
    const { app } = build();
    const { token } = await signIn(app);
    const res = await post(app, token, { photos: [buffer] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(code);
    expect(storage.files.size).toBe(0);
    expect(await Donation.countDocuments()).toBe(0);
  });

  it('hides another donor’s photo (404) and never returns storage keys', async () => {
    const { app } = build();
    const owner = await signIn(app);
    const created = await post(app, owner.token);
    const photoId = created.body.donation.photos[0].id;
    expect(JSON.stringify(created.body)).not.toMatch(/storageKey|https?:\/\//);
    const other = await signIn(app);
    const res = await get(
      app,
      other.token,
      `/donations/${created.body.donation.id}/photos/${photoId}`,
    );
    expect(res.status).toBe(404);
    const unknownPhoto = await get(
      app,
      owner.token,
      `/donations/${created.body.donation.id}/photos/${new mongoose.Types.ObjectId()}`,
    );
    expect(unknownPhoto.status).toBe(404);
  });

  it('paginates /donations/mine newest first and returns only the caller’s donations', async () => {
    const { app } = build();
    const donor = await signIn(app);
    const other = await signIn(app);
    await post(app, other.token);
    const docs = Array.from({ length: 21 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date(NOW.getTime() - i * 60_000),
    }));
    const template = await post(app, donor.token);
    const base = await Donation.findById(template.body.donation.id).lean();
    await Donation.deleteOne({ _id: base._id });
    await Donation.collection.insertMany(
      docs.map((d) => ({ ...base, ...d, idempotencyKey: undefined })),
    );
    const first = await get(app, donor.token, '/donations/mine');
    const second = await get(app, donor.token, '/donations/mine?page=2');
    expect(first.body.total).toBe(21);
    expect(first.body.items).toHaveLength(20);
    expect(second.body.items).toHaveLength(1);
    expect(first.body.items[0].id).toBe(String(docs[0]._id));
    expect(second.body.items[0].id).toBe(String(docs[20]._id));
  });

  it('lists nothing for a new donor, an empty page past the end, and refuses a repeated page', async () => {
    const { app } = build();
    const donor = await signIn(app);
    const empty = await get(app, donor.token, '/donations/mine');
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ items: [], total: 0, page: 1 });
    await post(app, donor.token);
    const past = await get(app, donor.token, '/donations/mine?page=9');
    expect(past.status).toBe(200);
    expect(past.body).toMatchObject({ items: [], total: 1, page: 9 });
    const repeated = await get(app, donor.token, '/donations/mine?page=1&page=2');
    expect(repeated.status).toBe(400);
    expect(repeated.body.error.code).toBe('PAGE_INVALID');
    const listed = (await get(app, donor.token, '/donations/mine')).body.items[0];
    expect(JSON.stringify(listed)).not.toMatch(/storageKey|idempotency|fingerprint|"ip"/i);
  });

  it('uses sanitizeFilter-safe queries: an operator object in an id path is a 404, not a query', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const res = await get(app, token, '/donations/%7B%22%24ne%22%3Anull%7D');
    expect(res.status).toBe(404);
  });
});

describe('authentication and authorisation on every route (Phase 4 review)', () => {
  it('refuses every route without a token or with a malformed one (401), storing nothing', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const { id } = (await post(app, token)).body.donation;
    const photoId = (await Donation.findById(id)).photos[0]._id;
    const routes = [
      ['post', '/api/v1/donations'],
      ['get', '/api/v1/donations/mine'],
      ['get', `/api/v1/donations/${id}`],
      ['post', `/api/v1/donations/${id}/cancel`],
      ['get', `/api/v1/donations/${id}/photos/${photoId}`],
    ];
    for (const [method, path] of routes) {
      expect((await request(app)[method](path)).status, `${method} ${path}`).toBe(401);
      const bad = await request(app)[method](path).set('Authorization', 'Bearer not.a.jwt');
      expect(bad.status, `${method} ${path} (bad token)`).toBe(401);
    }
    expect(await Donation.countDocuments({ status: 'listed' })).toBe(1);
  });

  it('refuses posting and cancelling for NGO, volunteer and admin roles (403)', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const { id } = (await post(app, token)).body.donation;
    for (const role of ['ngo', 'volunteer', 'admin']) {
      const other = await signIn(app, { role });
      expect((await post(app, other.token)).status, role).toBe(403);
      const cancel = await request(app)
        .post(`/api/v1/donations/${id}/cancel`)
        .set('Authorization', `Bearer ${other.token}`)
        .send({});
      expect(cancel.status, role).toBe(403);
      expect((await get(app, other.token, '/donations/mine')).status, role).toBe(403);
    }
    expect(await Donation.countDocuments()).toBe(1);
    expect((await Donation.findById(id)).status).toBe('listed');
  });

  it('treats 12-character ids as unknown (404), never as a lookup', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    await post(app, token);
    for (const id of ['aaaaaaaaaaaa', 'abcdefghijkl']) {
      expect((await get(app, token, `/donations/${id}`)).status).toBe(404);
      const cancel = await request(app)
        .post(`/api/v1/donations/${id}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(cancel.status).toBe(404);
    }
  });
  it('refuses an operator object as a cancel reason', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const { id } = (await post(app, token)).body.donation;
    const res = await request(app)
      .post(`/api/v1/donations/${id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: { $ne: null } });
    expect(res.status).toBe(400);
    expect((await Donation.findById(id)).status).toBe('listed');
  });
});

describe('expiry write side, D17 (not wired, not scheduled)', () => {
  const PAST = new Date('2026-12-21T05:00:00.000Z');

  async function overdue(app, token, count = 1) {
    const ids = [];
    for (let i = 0; i < count; i += 1) {
      const { id } = (await post(app, token)).body.donation;
      await Donation.updateOne({ _id: id }, { safeUntil: PAST });
      ids.push(id);
    }
    return ids;
  }

  it('with the real audit service: expires once, with one system entry and no actor', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [id] = await overdue(app, token);
    const before = await AuditLog.countDocuments();
    const expireOne = createExpireOne({ audit: recordAudit });
    expect(await expireOne(id, NOW)).toBe(true);
    expect(await expireOne(id, NOW)).toBe(false);
    expect((await Donation.findById(id)).status).toBe('expired');
    expect(await AuditLog.countDocuments()).toBe(before + 1);
    const entries = await AuditLog.find({ action: 'donation.expired' }).lean();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      entity: 'donation',
      entityId: String(id),
      ip: 'system',
      before: { status: 'listed' },
      after: { status: 'expired' },
    });
    expect(entries[0]).not.toHaveProperty('actor');
  });

  it('with the real audit service: a failure after the audit write rolls both back', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [id] = await overdue(app, token);
    const before = await AuditLog.countDocuments();
    const failAfterWrite = async (entry, options) => {
      await recordAudit(entry, options);
      throw new Error('failure after the audit write');
    };
    await expect(createExpireOne({ audit: failAfterWrite })(id, NOW)).rejects.toThrow(
      'failure after the audit write',
    );
    expect((await Donation.findById(id)).status).toBe('listed');
    expect(await AuditLog.countDocuments()).toBe(before);
    expect(await createExpireOne({ audit: recordAudit })(id, NOW)).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'donation.expired' })).toBe(1);
  });

  it('with the real audit service: an entry with an actor is refused and rolled back', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [id] = await overdue(app, token);
    const before = await AuditLog.countDocuments();
    const withActor = (entry, options) =>
      recordAudit({ ...entry, actor: new mongoose.Types.ObjectId() }, options);
    await expect(createExpireOne({ audit: withActor })(id, NOW)).rejects.toMatchObject({
      name: 'InvalidAuditEntryError',
      reason: 'SYSTEM_ACTOR_NOT_ALLOWED',
    });
    expect((await Donation.findById(id)).status).toBe('listed');
    expect(await AuditLog.countDocuments()).toBe(before);
  });

  it('with the real audit service: two concurrent calls expire once, with one entry', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [id] = await overdue(app, token);
    const expireOne = createExpireOne({ audit: recordAudit });
    const results = await Promise.all([expireOne(id, NOW), expireOne(id, NOW)]);
    expect([...results].sort()).toEqual([false, true]);
    const doc = await Donation.findById(id).lean();
    expect([doc.status, doc.expiredAt.toISOString()]).toEqual(['expired', NOW.toISOString()]);
    const entries = await AuditLog.find({ entity: 'donation', entityId: String(id) }).lean();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'donation.expired',
      ip: 'system',
      before: { status: 'listed' },
      after: { status: 'expired' },
    });
    expect(entries[0]).not.toHaveProperty('actor');
  });

  it('with the real audit service: races a donor cancel, exactly one wins with one entry', async () => {
    const { app } = build({ audit: recordAudit });
    const { token, user } = await signIn(app);
    const [id] = await overdue(app, token);
    // Entries written while posting (real writer) are not part of the race.
    const baseline = await AuditLog.countDocuments({ entity: 'donation', entityId: String(id) });
    const [expired, cancel] = await Promise.all([
      createExpireOne({ audit: recordAudit })(id, NOW),
      request(app)
        .post(`/api/v1/donations/${id}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({}),
    ]);
    const doc = await Donation.findById(id).lean();
    const entries = await AuditLog.find({ entity: 'donation', entityId: String(id) }).lean();
    expect(entries).toHaveLength(baseline + 1);
    const raced = entries.filter(
      (e) => e.action === 'donation.expired' || e.action === 'donation.cancelled',
    );
    expect(raced).toHaveLength(1);
    if (expired) {
      expect([doc.status, cancel.status]).toEqual(['expired', 409]);
      expect(cancel.body.error.code).toBe('DONATION_STATE_CONFLICT');
      expect(raced[0]).toMatchObject({ action: 'donation.expired', ip: 'system' });
      expect(raced[0]).not.toHaveProperty('actor');
    } else {
      expect([doc.status, cancel.status]).toEqual(['cancelled', 200]);
      expect(raced[0]).toMatchObject({
        action: 'donation.cancelled',
        before: { status: 'listed' },
        after: { status: 'cancelled' },
      });
      expect(String(raced[0].actor)).toBe(String(user._id));
      expect(raced[0].ip).not.toBe('system');
    }
  });

  it('with a D17-style writer: expires once, conditionally, with a system entry', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [due] = await overdue(app, token);
    const notDue = (await post(app, token)).body.donation.id;
    auditLog.length = 0;
    const expireOne = createExpireOne({ audit: testAudit });
    expect(await expireOne(due, NOW)).toBe(true);
    expect(await expireOne(due, NOW)).toBe(false);
    expect(await expireOne(notDue, NOW)).toBe(false);
    expect(await expireOne('not-an-id', NOW)).toBe(false);
    expect(await expireOne({ $ne: null }, NOW)).toBe(false);
    const doc = await Donation.findById(due);
    expect([doc.status, doc.expiredAt.toISOString()]).toEqual(['expired', NOW.toISOString()]);
    expect((await Donation.findById(notDue)).status).toBe('listed');
    expect(auditLog).toEqual([
      expect.objectContaining({ action: 'donation.expired', ip: 'system', entity: 'donation' }),
    ]);
    expect(auditLog[0]).not.toHaveProperty('actor');
    await expect(expireOne(due, new Date('nope'))).rejects.toThrow(TypeError);
  });

  it('API contract: every donation response has exactly the documented fields', async () => {
    const DONATION_FIELDS = [
      'acceptedAt',
      'address',
      'allocationRound',
      'cancelledAt',
      'createdAt',
      'declaration',
      'donor',
      'donorOrganization',
      'estKg',
      'expiredAt',
      'id',
      'items',
      'location',
      'notes',
      'photos',
      'pickupWindow',
      'preparedAt',
      'safeUntil',
      'servings',
      'status',
      'storage',
      'temperatureC',
    ];
    const keys = (o) => Object.keys(o).sort();
    const { app } = build();
    const { token } = await signIn(app);
    const created = await post(app, token);
    expect(keys(created.body)).toEqual(['donation', 'replayed', 'serverTime']);
    const { donation } = created.body;
    expect(keys(donation)).toEqual(DONATION_FIELDS);
    expect(keys(donation.photos[0])).toEqual(['height', 'id', 'width']);
    expect(keys(donation.declaration)).toEqual(['acceptedAt', 'version']);
    const list = (await get(app, token, '/donations/mine')).body;
    expect(keys(list)).toEqual(['items', 'page', 'pageSize', 'serverTime', 'total']);
    expect(keys(list.items[0])).toEqual(DONATION_FIELDS);
    const one = (await get(app, token, `/donations/${donation.id}`)).body;
    expect(keys(one)).toEqual(['donation', 'serverTime']);
    expect(keys(one.donation)).toEqual(DONATION_FIELDS);
    const cancelled = (await cancel(app, token, donation.id)).body;
    expect(keys(cancelled)).toEqual(['donation', 'serverTime']);
    expect(keys(cancelled.donation)).toEqual(DONATION_FIELDS);
  });

  it('expires exactly at the use-by instant, not 1 ms before, and never a cancelled listing', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const id = (await post(app, token)).body.donation.id;
    const cancelledId = (await post(app, token)).body.donation.id;
    await Donation.updateMany({}, { $set: { safeUntil: NOW } });
    await Donation.updateOne({ _id: cancelledId }, { $set: { status: 'cancelled' } });
    auditLog.length = 0;
    const expireOne = createExpireOne({ audit: testAudit });
    expect(await expireOne(id, new Date(NOW.getTime() - 1))).toBe(false);
    expect((await Donation.findById(id)).status).toBe('listed');
    expect(await expireOne(cancelledId, NOW)).toBe(false);
    expect(await expireOne(id, NOW)).toBe(true);
    expect((await Donation.findById(cancelledId)).status).toBe('cancelled');
    expect(auditLog).toHaveLength(1);
  });

  it('rolls back when the audit write fails, so the next run retries', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [id] = await overdue(app, token);
    auditFails = true;
    try {
      await expect(createExpireOne({ audit: testAudit })(id, NOW)).rejects.toThrow();
    } finally {
      auditFails = false;
    }
    expect((await Donation.findById(id)).status).toBe('listed');
    expect(await createExpireOne({ audit: testAudit })(id, NOW)).toBe(true);
  });

  it('races a donor cancel: exactly one wins, with one audit entry', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const [id] = await overdue(app, token);
    auditLog.length = 0;
    const [expired, cancel] = await Promise.all([
      createExpireOne({ audit: testAudit })(id, NOW).catch(() => false),
      request(app)
        .post(`/api/v1/donations/${id}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({}),
    ]);
    const status = (await Donation.findById(id)).status;
    if (expired) expect([status, cancel.status]).toEqual(['expired', 409]);
    else expect([status, cancel.status]).toEqual(['cancelled', 200]);
    expect(auditLog).toHaveLength(1);
  });

  it('runs end to end with the runner: batches, then finds nothing on the next run', async () => {
    const { app, donations } = build();
    const { token } = await signIn(app);
    await overdue(app, token, 3);
    auditLog.length = 0;
    const runner = createExpiryRunner({
      findDue: (at, limit) => donations.findDueForExpiry(at, limit),
      expireOne: createExpireOne({ audit: testAudit }),
      now: () => NOW,
      batchLimit: 2,
      logger,
    });
    expect(await runner.runOnce()).toEqual({ due: 2, expired: 2, skipped: 0, failed: 0 });
    expect(await runner.runOnce()).toEqual({ due: 1, expired: 1, skipped: 0, failed: 0 });
    expect(await runner.runOnce()).toEqual({ due: 0, expired: 0, skipped: 0, failed: 0 });
    expect(auditLog).toHaveLength(3);
  });

  it('two runners at once expire each donation once', async () => {
    const { app, donations } = build();
    const { token } = await signIn(app);
    await overdue(app, token, 3);
    auditLog.length = 0;
    const make = () =>
      createExpiryRunner({
        findDue: (at, limit) => donations.findDueForExpiry(at, limit),
        expireOne: createExpireOne({ audit: testAudit }),
        now: () => NOW,
        logger,
      });
    const [a, b] = await Promise.all([make().runOnce(), make().runOnce()]);
    expect(a.expired + b.expired).toBe(3);
    expect(await Donation.countDocuments({ status: 'expired' })).toBe(3);
    expect(auditLog).toHaveLength(3);
  });
});

describe('failure paths (Phase 4 reliability review)', () => {
  /** Nothing internal may reach a client: no path, storage key, stack or raw error text. */
  function expectSafeBody(res, ...secrets) {
    const text = JSON.stringify(res.body);
    for (const secret of ['/var/secret', '/tmp/', 'libvips', 'storage down', 'stack', ...secrets]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(res.body)).toEqual(['error']);
  }
  const loggedText = () => JSON.stringify(logger.error.mock.calls);

  it('photo processing failure: 400 IMAGE_INVALID, nothing stored, logged without the message', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    fail.process = true;
    const res = await post(app, token);
    expect([res.status, codesOf(res)]).toEqual([400, ['photos:IMAGE_INVALID']]);
    expectSafeBody(res);
    expect(await Donation.countDocuments()).toBe(0);
    expect(storage.files.size).toBe(0);
    expect(auditLog).toHaveLength(0);
    expect(loggedText()).toContain('donation_photo_processing_failed');
    expect(loggedText()).not.toContain('/tmp/upload-123');
  });

  it('storage fails mid-upload and cleanup fails too: 503, no listing, orphan logged without its key', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    failPutAt = 1;
    fail.remove = true;
    const res = await post(app, token, { photos: [png(), png(3, 3)] });
    expect([res.status, res.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    const [orphanKey] = [...storage.files.keys()];
    expect(orphanKey).toBeDefined();
    expectSafeBody(res, orphanKey);
    expect(await Donation.countDocuments()).toBe(0);
    expect(auditLog).toHaveLength(0);
    expect(loggedText()).toContain('donation_photo_cleanup_failed');
    expect(loggedText()).not.toContain(orphanKey);
    expect(loggedText()).not.toContain('/var/secret');
  });

  it('audit fails and cleanup fails: rolled back, 500 with a code only, orphans logged without keys', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    auditFails = true;
    fail.remove = true;
    const res = await post(app, token);
    expect([res.status, res.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    const keys = [...storage.files.keys()];
    expectSafeBody(res, ...keys);
    expect(await Donation.countDocuments()).toBe(0);
    for (const key of keys) expect(loggedText()).not.toContain(key);
  });

  it('cancel whose audit write fails: rolled back, still listed, and a retry then succeeds once', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const { id } = (await post(app, token)).body.donation;
    auditLog.length = 0;
    auditFails = true;
    const cancel = () =>
      request(app)
        .post(`/api/v1/donations/${id}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({});
    const failed = await cancel();
    expect([failed.status, failed.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    expectSafeBody(failed);
    const doc = await Donation.findById(id);
    expect([doc.status, doc.cancelledAt]).toEqual(['listed', undefined]);
    expect(auditLog).toHaveLength(0);
    auditFails = false;
    expect((await cancel()).status).toBe(200);
    expect((await cancel()).status).toBe(409);
    expect(auditLog.map((e) => e.action)).toEqual(['donation.cancelled']);
  });

  it('recovers after an interrupted create: a retry with the same key lists once', async () => {
    // Photos were stored, then the commit failed and cleanup failed (as if the process died):
    // nothing was committed under the key, so the retry is a fresh create, not a replay.
    const { app } = build();
    const { token } = await signIn(app);
    const key = 'interrupted-key-01';
    auditFails = true;
    fail.remove = true;
    expect((await post(app, token, { key })).status).toBe(500);
    const orphans = storage.files.size;
    expect(orphans).toBe(1);
    auditFails = false;
    fail.remove = false;
    const retry = await post(app, token, { key });
    expect([retry.status, retry.body.replayed]).toEqual([201, false]);
    const again = await post(app, token, { key });
    expect([again.status, again.body.replayed, again.body.donation.id]).toEqual([
      200,
      true,
      retry.body.donation.id,
    ]);
    expect(await Donation.countDocuments()).toBe(1);
    expect(storage.files.size).toBe(orphans + 1);
    expect(auditLog.map((e) => e.action)).toEqual(['donation.created']);
  });
  it('photo read with storage down: 503 STORAGE_UNAVAILABLE, no key or path in the body', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const { id } = (await post(app, token)).body.donation;
    const { photos } = await Donation.findById(id);
    fail.get = true;
    const res = await request(app)
      .get(`/api/v1/donations/${id}/photos/${photos[0]._id}`)
      .set('Authorization', `Bearer ${token}`);
    expect([res.status, res.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    expectSafeBody(res, photos[0].storageKey);
    expect(res.headers['cache-control'] ?? '').not.toMatch(/public/);
  });

  it('a donation read never exposes storage keys, fingerprints or declaration IPs', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const created = await post(app, token, { key: 'privacy-key-001' });
    const { id } = created.body.donation;
    const stored = await Donation.findById(id).lean();
    for (const res of [
      created,
      await get(app, token, `/donations/${id}`),
      await get(app, token, '/donations/mine'),
    ]) {
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(stored.photos[0].storageKey);
      expect(text).not.toContain(stored.idempotencyFingerprint);
      expect(text).not.toContain('idempotencyKey');
      expect(text).not.toMatch(/"ip"/);
    }
  });
});

describe('data export design (exportMine, not mounted)', () => {
  it('returns only the caller’s listings in every status, oldest first, with no secrets', async () => {
    const { app, donations } = build();
    const { token, user } = await signIn(app);
    const first = (await post(app, token, { key: 'export-key-0001' })).body.donation.id;
    const second = (await post(app, token)).body.donation.id;
    expect((await cancel(app, token, first, { reason: 'plans changed' })).status).toBe(200);
    const other = await signIn(app);
    await post(app, other.token);

    const out = await donations.exportMine({ userId: String(user._id) });
    expect(out.exportedAt).toEqual(NOW);
    expect(out.donations.map((d) => [d.id, d.status, d.cancelReason])).toEqual([
      [first, 'cancelled', 'plans changed'],
      [second, 'listed', null],
    ]);
    const stored = await Donation.find({ donor: user._id }).lean();
    const text = JSON.stringify(out);
    for (const doc of stored) {
      expect(text).not.toContain(doc.photos[0].storageKey);
      if (doc.idempotencyFingerprint) expect(text).not.toContain(doc.idempotencyFingerprint);
    }
    expect(text).not.toContain('export-key-0001');
    expect(text).not.toMatch(/"ip"/);
  });

  it('includes expired listings and orders a large history stably across batches', async () => {
    const { app, donations } = build();
    const { token, user } = await signIn(app);
    const firstId = (await post(app, token)).body.donation.id;
    const base = await Donation.findById(firstId).lean();
    // 249 more, created in the same millisecond, so order falls back to `_id` across 3 batches.
    const copies = Array.from({ length: 249 }, () => {
      const { _id, ...rest } = base;
      return { ...rest, status: 'expired', expiredAt: NOW, createdAt: base.createdAt };
    });
    await Donation.insertMany(copies, { timestamps: false });
    const out = await donations.exportMine({ userId: String(user._id) });
    expect(out.donations).toHaveLength(250);
    const ids = out.donations.map((d) => d.id);
    expect(ids[0]).toBe(firstId);
    expect(ids.slice(1)).toEqual([...ids.slice(1)].sort());
    expect(new Set(out.donations.map((d) => d.status))).toEqual(new Set(['listed', 'expired']));
  });

  it('closes the cursor and fails when a record cannot be exported', async () => {
    const { app, donations } = build();
    const { user } = await signIn(app);
    const close = vi.fn(async () => ({ done: true }));
    const cursor = {
      [Symbol.asyncIterator]() {
        let sent = false;
        return {
          next: async () => (sent ? { done: true } : ((sent = true), { done: false, value: null })),
          return: close,
        };
      },
    };
    const spy = vi.spyOn(Donation, 'find').mockReturnValueOnce({
      sort: () => ({ lean: () => ({ cursor: () => cursor }) }),
    });
    try {
      await expect(donations.exportMine({ userId: String(user._id) })).rejects.toThrow(TypeError);
    } finally {
      spy.mockRestore();
    }
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('returns an empty export for a user with no listings and 404 for a malformed id', async () => {
    const { app, donations } = build();
    const { user } = await signIn(app);
    expect((await donations.exportMine({ userId: String(user._id) })).donations).toEqual([]);
    await expect(donations.exportMine({ userId: { $ne: null } })).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});

describe('unacknowledged commit (UnknownTransactionCommitResult)', () => {
  /** Run the real transaction, then throw as a lost commit acknowledgement would. */
  function commitThenThrow({ existsFails = false, existsAbsent = false, label = null } = {}) {
    const realStart = mongoose.startSession.bind(mongoose);
    const startSpy = vi.spyOn(mongoose, 'startSession').mockImplementationOnce(async () => {
      const session = await realStart();
      const realWith = session.withTransaction.bind(session);
      session.withTransaction = async (fn) => {
        await realWith(fn);
        throw Object.assign(new Error('commit not acknowledged'), {
          name: 'MongoServerError',
          hasErrorLabel: (l) => l === label,
        });
      };
      return session;
    });
    const existsSpy = existsFails
      ? vi.spyOn(Donation, 'exists').mockRejectedValueOnce(new Error('db down'))
      : existsAbsent
        ? vi.spyOn(Donation, 'exists').mockResolvedValueOnce(null)
        : null;
    return () => {
      startSpy.mockRestore();
      existsSpy?.mockRestore();
    };
  }

  it('keeps the photos and reports success when the listing did commit', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const restore = commitThenThrow();
    try {
      const res = await post(app, token);
      expect(res.status).toBe(201);
    } finally {
      restore();
    }
    const [donation] = await Donation.find().lean();
    expect(donation.photos).toHaveLength(1);
    expect(storage.files.has(donation.photos[0].storageKey)).toBe(true);
    expect(auditLog.filter((e) => e.action === 'donation.created')).toHaveLength(1);
  });

  it('keeps the photos when the result is labelled unknown, even if a read finds nothing', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const restore = commitThenThrow({
      existsAbsent: true,
      label: 'UnknownTransactionCommitResult',
    });
    try {
      expect((await post(app, token)).status).toBe(500);
    } finally {
      restore();
    }
    const [donation] = await Donation.find().lean();
    expect(storage.files.has(donation.photos[0].storageKey)).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'donation_commit_unknown' }),
      expect.any(String),
    );
  });

  it('removes the photos when absence is confirmed (no unknown-commit label)', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const restore = commitThenThrow({ existsAbsent: true });
    try {
      expect((await post(app, token)).status).toBe(500);
    } finally {
      restore();
    }
    // The read was told "absent", so the photos go even though the fake commit wrote the
    // listing: this pins the `false` branch, which the audit-failure test covers for real.
    const [donation] = await Donation.find().lean();
    expect(storage.files.has(donation.photos[0].storageKey)).toBe(false);
  });

  it('keeps the photos and fails when the outcome cannot be checked', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const restore = commitThenThrow({ existsFails: true });
    try {
      expect((await post(app, token)).status).toBe(500);
    } finally {
      restore();
    }
    // The listing did commit; its photo must still be there.
    const [donation] = await Donation.find().lean();
    expect(storage.files.has(donation.photos[0].storageKey)).toBe(true);
  });
});

describe('orphan photo report (recovery tooling, report only)', () => {
  const HOUR = 60 * 60 * 1000;
  const old = new Date(NOW.getTime() - 2 * HOUR);

  it('finds photos left by a failed create, never a listed photo, never a recent key', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    await post(app, token);
    const [listedKey] = [...storage.files.keys()];
    auditFails = true;
    fail.remove = true;
    expect((await post(app, token)).status).toBe(500);
    const orphanKey = [...storage.files.keys()].find((k) => k !== listedKey);
    const inFlight = `${'c'.repeat(48)}.jpg`;
    const report = await findOrphanPhotos(
      [
        { key: listedKey, storedAt: old },
        { key: orphanKey, storedAt: old },
        { key: inFlight, storedAt: new Date(NOW.getTime() - 60_000) },
        { key: `${'d'.repeat(48)}.png` },
        { key: '../../etc/passwd', storedAt: old },
        { key: { $ne: null }, storedAt: old },
        null,
      ],
      { now: NOW },
    );
    expect(report).toEqual({
      orphans: [orphanKey],
      referenced: 1,
      tooRecent: [inFlight, `${'d'.repeat(48)}.png`],
      invalid: 3,
    });
    // Report only: nothing was deleted.
    expect(storage.files.has(orphanKey)).toBe(true);
  });

  it('counts photos of cancelled and expired listings as referenced, never orphans', async () => {
    const { app } = build();
    const { token } = await signIn(app);
    const cancelledId = (await post(app, token)).body.donation.id;
    const expiredId = (await post(app, token)).body.donation.id;
    expect((await cancel(app, token, cancelledId)).status).toBe(200);
    await Donation.updateOne({ _id: expiredId }, { $set: { status: 'expired', expiredAt: NOW } });
    const keys = (await Donation.find().lean()).map((d) => ({
      key: d.photos[0].storageKey,
      storedAt: old,
    }));
    const report = await findOrphanPhotos(keys, { now: NOW });
    expect([report.orphans, report.referenced]).toEqual([[], 2]);
  });

  it('handles more keys than one query batch', async () => {
    const keys = Array.from({ length: 1201 }, (_, i) => ({
      key: `${i.toString(16).padStart(48, '0')}.jpg`,
      storedAt: old,
    }));
    const report = await findOrphanPhotos(keys, { now: NOW });
    expect([report.orphans.length, report.referenced, report.invalid]).toEqual([1201, 0, 0]);
  });

  it('is conservative with duplicates, future times and non-Date times', async () => {
    const k = (c) => `${c.repeat(48)}.jpg`;
    const report = await findOrphanPhotos(
      [
        // The older entry comes last, so "last one wins" would wrongly report these as orphans.
        { key: k('a'), storedAt: new Date(NOW.getTime() - 1000) },
        { key: k('a'), storedAt: old },
        { key: k('b') },
        { key: k('b'), storedAt: old },
        { key: k('e'), storedAt: new Date(NOW.getTime() + HOUR) }, // clock skew: future
        { key: k('f'), storedAt: old.toISOString() }, // a string is not trusted as an age
        { key: k('0'), storedAt: old },
        { key: k('0'), storedAt: old },
      ],
      { now: NOW },
    );
    expect(report).toEqual({
      orphans: [k('0')],
      referenced: 0,
      tooRecent: [k('a'), k('b'), k('e'), k('f')],
      invalid: 0,
    });
  });

  it('accepts uppercase-free keys only (storage creates lowercase hex)', async () => {
    const report = await findOrphanPhotos([{ key: `${'A'.repeat(48)}.jpg`, storedAt: old }], {
      now: NOW,
    });
    expect([report.invalid, report.orphans]).toEqual([1, []]);
  });

  it('refuses bad arguments', async () => {
    await expect(findOrphanPhotos('x')).rejects.toThrow(TypeError);
    await expect(findOrphanPhotos([], { now: new Date('x') })).rejects.toThrow(TypeError);
    await expect(findOrphanPhotos([], { minAgeMs: -1 })).rejects.toThrow(TypeError);
  });
});

describe('process-wide photo limits (C1)', () => {
  const BOUNDARY = 'c1-test-boundary';
  /** A complete multipart body, as the client sends it. */
  function multipart(data = payload(), photos = [png()]) {
    const parts = [
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="data"\r\n\r\n${JSON.stringify(data)}\r\n`,
      ...photos.map((photo, i) =>
        Buffer.concat([
          Buffer.from(
            `--${BOUNDARY}\r\nContent-Disposition: form-data; name="photos"; filename="p${i}.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          photo,
          Buffer.from('\r\n'),
        ]),
      ),
      `--${BOUNDARY}--\r\n`,
    ];
    return Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
  }

  let server;
  async function listen(app) {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  }
  afterEach(async () => {
    // Drop any connection a failed test left open, so cleanup never waits for it.
    server?.closeAllConnections();
    if (server) await new Promise((resolve) => server.close(resolve));
    server = undefined;
  });

  /**
   * A POST over a raw connection: `send` is written at once; with `declaredLength` larger than
   * `send`, the rest of the body never arrives (an upload still in progress). `headers` resolves
   * to the response headers; `response` keeps its `{ status, body }` shape.
   */
  function rawPost(
    token,
    { send = multipart(), declaredLength = send.length, key = 'c1-test-key' } = {},
  ) {
    const req = http.request({
      host: '127.0.0.1',
      port: server.address().port,
      method: 'POST',
      path: '/api/v1/donations',
      agent: false,
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': key,
        'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
        'Content-Length': declaredLength,
      },
    });
    let gotHeaders;
    const headers = new Promise((resolve) => (gotHeaders = resolve));
    const response = new Promise((resolve) => {
      req.on('response', (res) => {
        gotHeaders(res.headers);
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text || '{}') }));
      });
      req.on('error', (error) => resolve({ error: error.code }));
    });
    req.write(send);
    if (declaredLength === send.length) req.end();
    return { req, response, headers };
  }
  const within = (promise, ms = 3_000) =>
    Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve('timed out'), ms))]);
  const expectNothingStored = async () => {
    expect(await Donation.countDocuments()).toBe(0);
    expect(storage.files.size).toBe(0);
  };
  const busyReasons = () =>
    logger.error.mock.calls
      .filter(([entry]) => entry?.event === 'donation_photo_slots_busy')
      .map(([entry]) => entry.reason);

  it('refuses a post with 503 before reading its body when the admission limit is reached', async () => {
    const photoSlots = createPhotoSlots({ maxPending: 1 });
    const { app } = build({ photoSlots });
    const { token } = await signIn(app);
    await listen(app);
    const other = photoSlots.tryEnter('another-donor'); // another donor's post in progress

    // Only the first 100 bytes of a 20 MiB body are ever sent: a reply proves nothing waited for it.
    const { req, response } = rawPost(token, {
      send: multipart().subarray(0, 100),
      declaredLength: 20 * 1024 * 1024,
    });
    const res = await within(response);
    req.destroy();
    expect(res).toEqual({ status: 503, body: { error: { code: 'STORAGE_UNAVAILABLE' } } });
    expect(processing.max).toBe(0);
    await expectNothingStored();
    expect(photoSlots.stats()).toMatchObject({ pending: 1, active: 0, queued: 0 });

    other();
    expect((await post(app, token)).status).toBe(201);
    expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
  });

  it('frees the admission place after success, a processing failure and a rejected upload', async () => {
    const photoSlots = createPhotoSlots({ maxPending: 1 });
    const { app } = build({ photoSlots });
    const { token } = await signIn(app);

    // The post holds the only place while it runs: a second post is refused meanwhile.
    let release;
    holdProcessing = new Promise((resolve) => (release = resolve));
    const first = post(app, token).then((res) => res);
    await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1));
    const meanwhile = await post(app, token, { key: 'c1-meanwhile' });
    expect([meanwhile.status, meanwhile.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    release();
    holdProcessing = undefined;
    expect((await first).status).toBe(201);
    await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));

    // Each later post is admitted (not 503), so each earlier one freed its place.
    fail.process = true;
    expect((await post(app, token, { key: 'c1-failure-1' })).status).toBe(400);
    await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    fail.process = false;

    // Refused by multer (5 photos): the handler never runs, the place is still freed.
    const tooMany = await post(app, token, { key: 'c1-failure-2', photos: Array(5).fill(png()) });
    expect([tooMany.status, tooMany.body.error.code]).toEqual([400, 'PHOTO_LIMIT']);
    await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    expect((await post(app, token, { key: 'c1-after' })).status).toBe(201);
    expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
  });

  it('a client that leaves before admission (during an async step before it) takes no place', async () => {
    const photoSlots = createPhotoSlots({ maxPending: 1 });
    const tryEnter = vi.spyOn(photoSlots, 'tryEnter');
    // The route's async step just before admission (as `authenticate` awaiting the database):
    // the first post waits here until the test lets it go on.
    let arrived;
    const reached = new Promise((resolve) => (arrived = resolve));
    let resume;
    let closedBeforeAdmission = false;
    let held = false;
    const uploadLimiter = (req, res, next) => {
      if (held) return next();
      held = true;
      res.once('close', () => (closedBeforeAdmission = true));
      new Promise((resolve) => (resume = resolve)).then(() => next());
      arrived();
    };
    const { app } = build({ photoSlots, uploadLimiter });
    const { token } = await signIn(app);
    await listen(app);

    const { req } = rawPost(token); // the whole upload is sent
    await reached;
    req.destroy(); // the client leaves while the step before admission is still waiting
    await vi.waitFor(() => expect(closedBeforeAdmission).toBe(true)); // `close` has fired
    resume(); // the step goes on, and admission runs for a post whose client has gone
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(tryEnter).not.toHaveBeenCalled();
    expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
    expect(processing.max).toBe(0);
    await expectNothingStored();

    // The only place is still free: the next valid post is admitted and succeeds.
    const next = await post(app, token, { key: 'c1-after-early-close' });
    expect(next.status).toBe(201);
    expect(tryEnter).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 }),
    );
  });

  it('frees the admission place when the client aborts during the upload, storing nothing', async () => {
    const photoSlots = createPhotoSlots({ maxPending: 1 });
    const { app } = build({ photoSlots });
    const { token } = await signIn(app);
    await listen(app);

    const { req } = rawPost(token, {
      send: multipart().subarray(0, 200),
      declaredLength: 1024 * 1024,
    });
    await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1));
    req.destroy(); // the client gives up mid-upload
    await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    expect(processing.max).toBe(0);
    await expectNothingStored();
  });

  it('a client that disconnects while its post waits keeps the place until the post is done', async () => {
    const photoSlots = createPhotoSlots({ maxActive: 1, maxPending: 2, queueTimeoutMs: 60_000 });
    const { app } = build({ photoSlots });
    const { token } = await signIn(app);
    await listen(app);
    let finishOther;
    const other = photoSlots.run(() => new Promise((resolve) => (finishOther = resolve)));

    const { req } = rawPost(token);
    await vi.waitFor(() => expect(photoSlots.stats()).toMatchObject({ pending: 1, queued: 1 }));
    req.destroy(); // the client disconnects; the post still holds its photos in memory
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(photoSlots.stats()).toMatchObject({ pending: 1, queued: 1 });

    finishOther();
    await other;
    await vi.waitFor(() => expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0 }));
    // As before C1, a post whose client left is still completed: a retry replays it.
    expect(await Donation.countDocuments()).toBe(1);
  });

  it('refuses with 503 when a post waits longer than the processing wait, storing nothing', async () => {
    const photoSlots = createPhotoSlots({ maxActive: 1, maxPending: 2, queueTimeoutMs: 50 });
    const { app } = build({ photoSlots });
    const { token } = await signIn(app);
    let finishOther;
    const other = photoSlots.run(() => new Promise((resolve) => (finishOther = resolve)));

    const res = await post(app, token);
    expect([res.status, res.body]).toEqual([503, { error: { code: 'STORAGE_UNAVAILABLE' } }]);
    await expectNothingStored();
    expect(busyReasons()).toEqual(['queue_timeout']);
    finishOther();
    await other;
    await vi.waitFor(() =>
      expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 }),
    );
  });

  it('shutdown: processing, waiting and new posts all get 503 and store nothing', async () => {
    const photoSlots = createPhotoSlots({ maxActive: 1, maxPending: 3, queueTimeoutMs: 60_000 });
    const { app } = build({ photoSlots });
    const [a, b, c] = [await signIn(app), await signIn(app), await signIn(app)];
    let release;
    holdProcessing = new Promise((resolve) => (release = resolve));

    // Two photos: shutdown arrives while the first is being processed.
    const processingPost = post(app, a.token, { photos: [png(), png()] }).then((res) => res);
    await vi.waitFor(() => expect(processing.active).toBe(1));
    const waitingPost = post(app, b.token).then((res) => res);
    await vi.waitFor(() => expect(photoSlots.stats().queued).toBe(1));

    photoSlots.close();
    const waitingRes = await waitingPost;
    expect([waitingRes.status, waitingRes.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    const newRes = await post(app, c.token);
    expect([newRes.status, newRes.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    // Only the waiting post reached the service; the new one was refused before its upload.
    expect(busyReasons()).toEqual(['shutting_down']);

    // The photo under way finishes; the post stops before the second one.
    release();
    const done = await processingPost;
    expect([done.status, done.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    expect(processing.max).toBe(1);
    await expectNothingStored();
    expect(busyReasons()).toEqual(['shutting_down', 'shutting_down']);
    await vi.waitFor(() =>
      expect(photoSlots.stats()).toEqual({ pending: 0, active: 0, queued: 0, closed: true }),
    );
  });

  it('shutdown while a post is storing: it stops at the next photo and removes what it stored', async () => {
    const photoSlots = createPhotoSlots({ maxActive: 1, maxPending: 2, queueTimeoutMs: 60_000 });
    const { app } = build({ photoSlots });
    const { token } = await signIn(app);
    let release;
    holdPut = new Promise((resolve) => (release = resolve));

    const storingPost = post(app, token, { photos: [png(), png()] }).then((res) => res);
    await vi.waitFor(() => expect(putCalls).toBe(1)); // both photos processed, first put under way
    photoSlots.close();
    release(); // the first photo is stored; the second is never started

    const res = await storingPost;
    expect([res.status, res.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    expect(putCalls).toBe(1); // the second photo was never stored
    await expectNothingStored(); // and the first was removed again
    await vi.waitFor(() =>
      expect(photoSlots.stats()).toEqual({ pending: 0, active: 0, queued: 0, closed: true }),
    );
  });

  it('shutdown while a post is still uploading: its upload is refused with 503, storing nothing', async () => {
    const photoSlots = createPhotoSlots({ maxPending: 2 });
    const { app } = build({ photoSlots });
    const { token } = await signIn(app);
    await listen(app);
    const body = multipart();

    const { req, response } = rawPost(token, {
      send: body.subarray(0, 100),
      declaredLength: body.length,
    });
    await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1));
    photoSlots.close();
    req.end(body.subarray(100)); // the rest of the upload arrives after shutdown began

    const res = await within(response);
    expect(res).toEqual({ status: 503, body: { error: { code: 'STORAGE_UNAVAILABLE' } } });
    expect(processing.max).toBe(0);
    await expectNothingStored();
    expect(busyReasons()).toEqual(['shutting_down']);
    await vi.waitFor(() =>
      expect(photoSlots.stats()).toEqual({ pending: 0, active: 0, queued: 0, closed: true }),
    );
  });

  describe('admission while the post is between its upload and its handler', () => {
    /**
     * The route's admission steps around a gate standing in for the moment after multer has read
     * the upload and before the handler starts: `admitPost`, the gate, a handler that records it
     * ran, and `endAdmissionOnError`, as in `createDonationRouter`.
     */
    function gatedApp(photoSlots) {
      const gates = [];
      const handled = [];
      const closedAtGate = [];
      const app = express();
      app.post(
        '/post/:id',
        // As `authenticate` would: each id is its own donor unless `X-Test-User` says otherwise.
        (req, res, next) => {
          req.auth = { userId: req.get('X-Test-User') ?? `donor-${req.params.id}` };
          next();
        },
        admitPost(photoSlots),
        (req, res, next) => {
          res.once('close', () => closedAtGate.push(req.params.id));
          let open;
          const gate = new Promise((resolve) => (open = resolve));
          gates.push({ id: req.params.id, open: (error) => open(error) });
          gate.then((error) => next(error));
        },
        (req, res) => {
          handled.push(req.params.id);
          res.json({ ok: true });
          req.endAdmission?.();
        },
        endAdmissionOnError,
      );
      app.use((error, req, res, next) => {
        void next;
        res.status(error.status ?? 500).json({ error: { code: error.code ?? 'TEST_ERROR' } });
      });
      return { app, gates, handled, closedAtGate };
    }
    function send(id) {
      const req = http.request({
        host: '127.0.0.1',
        port: server.address().port,
        method: 'POST',
        path: `/post/${id}`,
        agent: false,
        headers: { 'Content-Type': 'text/plain', 'Content-Length': 2 },
      });
      const response = new Promise((resolve) => {
        req.on('response', (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text || '{}') }));
        });
        req.on('error', (error) => resolve({ error: error.code }));
      });
      req.end('ok'); // the whole body is sent: the "upload" is complete
      return { req, response };
    }

    it('a client that disconnects after its upload, before the handler starts, keeps its place', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 1 });
      const { app, gates, handled, closedAtGate } = gatedApp(photoSlots);
      await listen(app);

      const first = send('a');
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      first.req.destroy(); // disconnect now: upload done, handler not started
      await vi.waitFor(() => expect(closedAtGate).toEqual(['a'])); // the server saw the close
      expect(photoSlots.stats().pending).toBe(1); // still counted: it still holds its upload

      // The limit holds during the race: another post is refused.
      const second = await within(send('b').response);
      expect(second).toEqual({ status: 503, body: { error: { code: 'STORAGE_UNAVAILABLE' } } });

      gates[0].open(); // the handler now runs for the post whose client left
      await vi.waitFor(() => expect(handled).toEqual(['a']));
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));

      const third = send('c');
      await vi.waitFor(() => expect(gates).toHaveLength(2));
      gates[1].open();
      expect(await within(third.response)).toEqual({ status: 200, body: { ok: true } });
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });

    it('six disconnected posts between upload and handler still fill the limit of six', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 6 });
      const { app, gates, handled, closedAtGate } = gatedApp(photoSlots);
      await listen(app);
      const ids = ['1', '2', '3', '4', '5', '6'];

      const sent = ids.map((id) => send(id));
      await vi.waitFor(() => expect(gates).toHaveLength(6));
      sent.forEach(({ req }) => req.destroy());
      await vi.waitFor(() => expect(closedAtGate.toSorted()).toEqual(ids));
      expect(photoSlots.stats().pending).toBe(6);
      const seventh = await within(send('7').response);
      expect(seventh).toEqual({ status: 503, body: { error: { code: 'STORAGE_UNAVAILABLE' } } });
      expect(photoSlots.stats().pending).toBe(6); // never above the limit

      gates.forEach((gate) => gate.open());
      await vi.waitFor(() => expect(handled.toSorted()).toEqual(ids));
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });

    it('an error after the client left frees the place exactly once', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 2 });
      const { app, gates, handled, closedAtGate } = gatedApp(photoSlots);
      await listen(app);
      const other = photoSlots.tryEnter('another-donor'); // a second admitted post, so a double free would show

      const first = send('a');
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      first.req.destroy();
      await vi.waitFor(() => expect(closedAtGate).toEqual(['a']));
      expect(photoSlots.stats().pending).toBe(2);

      gates[0].open(new Error('multer failed')); // as when parsing fails: the handler never runs
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(photoSlots.stats().pending).toBe(1); // freed once, not twice
      expect(handled).toEqual([]);
      other();
      expect(photoSlots.stats().pending).toBe(0);
    });

    it('a post that is answered normally frees its place once the response is over', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 1 });
      const { app, gates } = gatedApp(photoSlots);
      await listen(app);
      const first = send('a');
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      expect(photoSlots.stats().pending).toBe(1);
      gates[0].open();
      expect(await within(first.response)).toEqual({ status: 200, body: { ok: true } });
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });
  });

  describe('per-donor limit (Finding 2)', () => {
    const STALL = 20 * 1024 * 1024; // declared body size; only the first 100 bytes are sent
    /** A post from `token` whose upload stays in progress until `req.destroy()`. */
    const stalled = (token, key) =>
      rawPost(token, { send: multipart().subarray(0, 100), declaredLength: STALL, key });
    const perUserWarnings = () =>
      logger.warn.mock.calls.filter(([entry]) => entry?.event === 'donation_upload_per_user_limit');
    const RATE_LIMITED = { status: 429, body: { error: { code: 'RATE_LIMITED' } } };
    const BUSY = { status: 503, body: { error: { code: 'STORAGE_UNAVAILABLE' } } };

    it('refuses a third post from a donor with two uploading, with 429 before reading its body', async () => {
      const photoSlots = createPhotoSlots(); // the defaults: 6 places, 2 per donor
      const { app } = build({ photoSlots });
      const [a, b] = [await signIn(app), await signIn(app)];
      const aId = String(a.user._id);
      await listen(app);
      const warningsBefore = perUserWarnings().length;

      const uploading = [stalled(a.token, 'uh-key-a-1'), stalled(a.token, 'uh-key-a-2')];
      await vi.waitFor(() => expect(photoSlots.pendingByUser()).toEqual({ [aId]: 2 }));
      const third = stalled(a.token, 'uh-key-a-3');
      const refused = await within(third.response);
      third.req.destroy();
      expect(refused).toEqual(RATE_LIMITED);
      // The longest a donor's place is held (the upload deadline), not a promised wait.
      expect((await third.headers)['retry-after']).toBe('120');
      expect(photoSlots.stats().pending).toBe(2); // the refused post took no place
      expect(processing.max).toBe(0);
      await expectNothingStored();
      // Logged as its own event, with no user or request details.
      const warnings = perUserWarnings().slice(warningsBefore);
      expect(warnings).toHaveLength(1);
      expect(Object.keys(warnings[0][0])).toEqual(['event']);
      expect(JSON.stringify(warnings[0])).not.toContain(aId);

      // Another donor is not affected by donor a's posts.
      expect((await post(app, b.token, { key: 'uh-key-b-1' })).status).toBe(201);

      uploading.forEach(({ req }) => req.destroy()); // donor a's uploads are abandoned
      await vi.waitFor(() => expect(photoSlots.pendingByUser()).toEqual({}));
      expect(photoSlots.stats().pending).toBe(0);
      expect((await post(app, a.token, { key: 'uh-key-a-after' })).status).toBe(201);
    });

    it('posts from one donor arriving together: exactly 2 are admitted, the rest get 429', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ photoSlots });
      const a = await signIn(app);
      await listen(app);

      const burst = Array.from({ length: 5 }, (_, i) => stalled(a.token, `uh-burst-${i}`));
      const results = await Promise.all(burst.map(({ response }) => within(response, 1_500)));
      expect(results.filter((r) => r.status === 429)).toEqual(Array(3).fill(RATE_LIMITED));
      const refusedHeaders = await Promise.all(
        burst.filter((_, i) => results[i].status === 429).map(({ headers }) => headers),
      );
      expect(refusedHeaders.map((h) => h['retry-after'])).toEqual(['120', '120', '120']);
      expect(results.filter((r) => r === 'timed out')).toHaveLength(2); // still uploading
      expect(photoSlots.pendingByUser()).toEqual({ [String(a.user._id)]: 2 });
      expect(photoSlots.stats().pending).toBe(2);

      burst.forEach(({ req }) => req.destroy());
      await vi.waitFor(() => expect(photoSlots.pendingByUser()).toEqual({}));
      expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
    });

    it('keeps the overall limit of six: a fourth donor is refused with 503 when three hold two each', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ photoSlots });
      const d = await signIn(app);
      await listen(app);
      const held = ['x', 'x', 'y', 'y', 'z', 'z'].map((donor) => photoSlots.tryEnter(donor));

      const fourth = stalled(d.token, 'uh-key-full');
      const res = await within(fourth.response);
      fourth.req.destroy();
      expect(res).toEqual(BUSY);
      expect((await fourth.headers)['retry-after']).toBeUndefined();
      expect(photoSlots.pendingByUser()).toEqual({ x: 2, y: 2, z: 2 });
      await expectNothingStored();

      held.forEach((leave) => leave());
      expect((await post(app, d.token, { key: 'uh-key-after-full' })).status).toBe(201);
      expect(photoSlots.pendingByUser()).toEqual({});
    });

    it("frees the donor's place after success, a processing failure, a rejected upload, an abort and a timeout", async () => {
      // One place per donor here, so a place not given back would refuse the next post with 429.
      const photoSlots = createPhotoSlots({ maxPendingPerUser: 1 });
      const { app } = build({ photoSlots, uploadDeadlineMs: 300 });
      const a = await signIn(app);
      await listen(app);
      const freed = () => vi.waitFor(() => expect(photoSlots.pendingByUser()).toEqual({}));

      expect((await post(app, a.token, { key: 'uh-key-ok' })).status).toBe(201); // success
      await freed();
      fail.process = true;
      expect((await post(app, a.token, { key: 'uh-key-fail' })).status).toBe(400); // processing fails
      fail.process = false;
      await freed();
      const tooMany = await post(app, a.token, {
        key: 'uh-key-multer',
        photos: Array(5).fill(png()),
      });
      expect(tooMany.body.error.code).toBe('PHOTO_LIMIT'); // refused by multer
      await freed();
      const aborted = stalled(a.token, 'uh-key-abort');
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1));
      aborted.req.destroy(); // the client gives up mid-upload
      await freed();
      const slow = stalled(a.token, 'uh-key-timeout');
      expect(await within(slow.response)).toEqual({
        status: 400,
        body: { error: { code: 'UPLOAD_TIMEOUT' } },
      });
      await freed();

      expect((await post(app, a.token, { key: 'uh-key-last' })).status).toBe(201);
      await freed();
      expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
    });

    it('a retry with the same Idempotency-Key is a post too: refused at the cap, replayed once free', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ photoSlots });
      const a = await signIn(app);
      await listen(app);
      const first = await post(app, a.token, { key: 'uh-key-retry' });
      expect(first.status).toBe(201);

      const uploading = [stalled(a.token, 'uh-key-r-1'), stalled(a.token, 'uh-key-r-2')];
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(2));
      const atCap = await post(app, a.token, { key: 'uh-key-retry' });
      expect([atCap.status, atCap.body.error.code]).toEqual([429, 'RATE_LIMITED']);

      uploading.forEach(({ req }) => req.destroy());
      await vi.waitFor(() => expect(photoSlots.pendingByUser()).toEqual({}));
      const replay = await post(app, a.token, { key: 'uh-key-retry' });
      expect([replay.status, replay.body.replayed, replay.body.donation.id]).toEqual([
        200,
        true,
        first.body.donation.id,
      ]);
      expect(await Donation.countDocuments()).toBe(1);
      expect(photoSlots.pendingByUser()).toEqual({});
    });

    it('during shutdown a donor at the cap is refused with 503, not 429', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ photoSlots });
      const a = await signIn(app);
      await listen(app);
      const aId = String(a.user._id);
      const held = [photoSlots.tryEnter(aId), photoSlots.tryEnter(aId)];
      photoSlots.close();

      const atShutdown = stalled(a.token, 'uh-key-shutdown');
      const res = await within(atShutdown.response);
      expect(res).toEqual(BUSY);
      expect((await atShutdown.headers)['retry-after']).toBeUndefined();
      held.forEach((leave) => leave());
      expect(photoSlots.pendingByUser()).toEqual({});
    });

    it('leaves the upload rate limiter as it was: its own 429 and headers, not the donor limit', async () => {
      const photoSlots = createPhotoSlots();
      const limiters = createRateLimiters({
        windowMinutes: 15,
        loginPerAccount: 10,
        authPerIp: 100,
        emailActionsPerAccount: 10,
        changePasswordPerUser: 10,
        apiPerIp: 1000,
        uploadsPerUser: 1,
      });
      const { app } = build({ photoSlots, uploadLimiter: limiters.uploads });
      const a = await signIn(app);
      expect((await post(app, a.token, { key: 'uh-key-limit-1' })).status).toBe(201);
      const limited = await post(app, a.token, { key: 'uh-key-limit-2' });
      expect([limited.status, limited.body]).toEqual([429, { error: { code: 'RATE_LIMITED' } }]);
      // express-rate-limit's draft-7 headers: Retry-After is the window, never the donor's 120 s.
      expect(limited.headers.ratelimit).toMatch(/limit=1, remaining=0/);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(120);
      expect(photoSlots.pendingByUser()).toEqual({}); // refused before admission
    });

    it('a post that reaches admission without an authenticated donor fails and is never counted', async () => {
      const photoSlots = createPhotoSlots();
      const app = express();
      app.post('/no-auth', admitPost(photoSlots), (req, res) => res.json({ ok: true }));
      app.use((error, req, res, next) => {
        void next;
        res.status(error.status ?? 500).json({ error: { name: error.name } });
      });
      const res = await request(app).post('/no-auth');
      expect([res.status, res.body.error.name]).toEqual([500, 'TypeError']);
      expect(photoSlots.stats().pending).toBe(0);
      expect(photoSlots.pendingByUser()).toEqual({});
    });
  });

  describe('checks before admission (pre-admission eligibility)', () => {
    const STALL = 20 * 1024 * 1024; // declared body size; only the first 100 bytes are sent
    const stalled = (token, key) =>
      rawPost(token, { send: multipart().subarray(0, 100), declaredLength: STALL, key });
    const CLOSED = {
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          details: [{ path: 'declaration.version', code: 'DECLARATION_VERSION_INVALID' }],
        },
      },
    };
    /** Refused before admission: no place taken, nothing decoded or stored. */
    const expectNotAdmitted = (photoSlots) => {
      expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
      expect(photoSlots.pendingByUser()).toEqual({});
      expect(processing.max).toBe(0);
    };
    /**
     * Fill every place with other donors' posts, so a post that reached admission would get 503:
     * any other answer shows it was refused before admission. Returns the release.
     */
    const fillEveryPlace = (photoSlots) => {
      const held = ['x', 'x', 'y', 'y', 'z', 'z'].map((donor) => photoSlots.tryEnter(donor));
      return () => {
        expect(photoSlots.pendingByUser()).toEqual({ x: 2, y: 2, z: 2 }); // none taken meanwhile
        held.forEach((leave) => leave());
      };
    };
    async function unverifiedOrganisation(user) {
      const org = await Organization.collection.insertOne({
        name: 'Fixture Kitchen',
        type: 'food_business',
        owner: user._id,
        verification: { status: 'pending' },
      });
      await mongoose.model('User').updateOne({ _id: user._id }, { organization: org.insertedId });
      return org.insertedId;
    }

    it('with posting closed, a post without a key is refused before admission, its body unread', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: {}, photoSlots });
      const a = await signIn(app);
      await listen(app);
      const release = fillEveryPlace(photoSlots);
      // No Idempotency-Key header at all.
      const req = http.request({
        host: '127.0.0.1',
        port: server.address().port,
        method: 'POST',
        path: '/api/v1/donations',
        agent: false,
        headers: {
          Authorization: `Bearer ${a.token}`,
          'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
          'Content-Length': STALL,
        },
      });
      const response = new Promise((resolve) => {
        req.on('response', (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text || '{}') }));
        });
      });
      req.write(multipart().subarray(0, 100)); // the rest never arrives
      const res = await within(response);
      req.destroy();
      expect(res).toEqual(CLOSED);
      release();
      expectNotAdmitted(photoSlots);
      await expectNothingStored();
    });

    it("with posting closed, a key with no listing (even another donor's) is refused before admission", async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: {}, photoSlots });
      const [a, b] = [await signIn(app), await signIn(app)];
      await Donation.collection.insertOne({ donor: b.user._id, idempotencyKey: 'pre-key-other' });
      await listen(app);
      const release = fillEveryPlace(photoSlots);
      for (const key of ['pre-key-unused', 'pre-key-other']) {
        const attempt = stalled(a.token, key);
        const res = await within(attempt.response);
        attempt.req.destroy();
        expect(res).toEqual(CLOSED);
      }
      release();
      expectNotAdmitted(photoSlots);
      expect(storage.files.size).toBe(0);
      expect(await Donation.countDocuments()).toBe(1); // only donor b's
    });

    it('after posting closes, an eligible donor replays a completed listing; a changed one gets 409', async () => {
      const open = build();
      const a = await signIn(open.app);
      const first = await post(open.app, a.token, { key: 'pre-key-replay' });
      expect(first.status).toBe(201);
      processing.max = 0;

      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: {}, photoSlots }); // posting closed now
      const replay = await post(app, a.token, { key: 'pre-key-replay' });
      expect([replay.status, replay.body.replayed, replay.body.donation.id]).toEqual([
        200,
        true,
        first.body.donation.id,
      ]);
      const changed = await post(app, a.token, {
        key: 'pre-key-replay',
        data: payload({ notes: 'Something else' }),
      });
      expect([changed.status, changed.body.error.code]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
      const fresh = await post(app, a.token, { key: 'pre-key-new' });
      expect([fresh.status, fresh.body]).toEqual([CLOSED.status, CLOSED.body]);
      expect(await Donation.countDocuments()).toBe(1);
      expect(processing.max).toBe(0); // nothing decoded after posting closed
      expect(photoSlots.pendingByUser()).toEqual({});

      // A retry of that listing is admitted as before: it counts towards the donor's limit.
      await listen(app);
      const uploading = stalled(a.token, 'pre-key-replay');
      await vi.waitFor(() =>
        expect(photoSlots.pendingByUser()).toEqual({ [String(a.user._id)]: 1 }),
      );
      uploading.req.destroy();
      await vi.waitFor(() => expect(photoSlots.pendingByUser()).toEqual({}));
    });

    const NO_RULE = {
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          details: [{ path: 'items', code: 'SAFETY_RULE_MISSING' }],
        },
      },
    };

    it('with the real declaration but no active rule, a post is refused before admission, its body unread', async () => {
      rules = [];
      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: null, photoSlots });
      const a = await signIn(app);
      await listen(app);
      const release = fillEveryPlace(photoSlots);
      for (const key of [undefined, 'pre-key-no-rule']) {
        const attempt = stalled(a.token, key);
        const res = await within(attempt.response);
        attempt.req.destroy();
        expect(res).toEqual(NO_RULE);
      }
      release();
      expectNotAdmitted(photoSlots);
      await expectNothingStored();
    });

    it('a refusal for no active rule leaves every place free for another eligible post', async () => {
      rules = [];
      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: null, photoSlots });
      const [a, b] = [await signIn(app), await signIn(app)];
      const data = payload();
      data.declaration = { accepted: true, version: '2026-12-v1' };
      for (let i = 0; i < 3; i += 1) {
        const refused = await post(app, a.token, { data, key: `pre-key-free-${i}` });
        expect([refused.status, refused.body]).toEqual([NO_RULE.status, NO_RULE.body]);
      }
      expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
      expect(photoSlots.pendingByUser()).toEqual({});
      expect(processing.max).toBe(0);

      // With an active rule the same declaration follows the normal posting path.
      rules = [fixtureRule];
      const accepted = await post(app, b.token, { data, key: 'pre-key-open' });
      expect(accepted.status).toBe(201);
      expect((await Donation.findById(accepted.body.donation.id)).declaration.version).toBe(
        '2026-12-v1',
      );
      expect(photoSlots.pendingByUser()).toEqual({});
    });

    it('with no active rule, an existing listing still replays; a changed one gets 409, a new one is refused', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: null, photoSlots });
      const a = await signIn(app);
      const data = payload();
      data.declaration = { accepted: true, version: '2026-12-v1' };
      const first = await post(app, a.token, { data, key: 'pre-key-rule-replay' });
      expect(first.status).toBe(201);
      processing.max = 0;

      rules = []; // the rule is no longer active
      const replay = await post(app, a.token, { data, key: 'pre-key-rule-replay' });
      expect([replay.status, replay.body.replayed, replay.body.donation.id]).toEqual([
        200,
        true,
        first.body.donation.id,
      ]);
      const changed = await post(app, a.token, {
        data: { ...data, notes: 'Something else' },
        key: 'pre-key-rule-replay',
      });
      expect([changed.status, changed.body.error.code]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
      const fresh = await post(app, a.token, { data, key: 'pre-key-rule-new' });
      expect([fresh.status, fresh.body]).toEqual([NO_RULE.status, NO_RULE.body]);
      expect(await Donation.countDocuments()).toBe(1);
      expect(processing.max).toBe(0);
      expect(photoSlots.pendingByUser()).toEqual({});
    });

    it('refuses an ineligible donor with 403 before admission, even when every place is taken', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ photoSlots });
      const a = await signIn(app);
      await unverifiedOrganisation(a.user);
      await listen(app);
      const release = fillEveryPlace(photoSlots);

      const attempt = stalled(a.token, 'pre-key-org');
      const res = await within(attempt.response);
      attempt.req.destroy();
      expect(res).toEqual({ status: 403, body: { error: { code: 'ORGANIZATION_NOT_VERIFIED' } } });
      release();
      expectNotAdmitted(photoSlots);
      await expectNothingStored();
    });

    it('an ineligible donor cannot replay a completed listing after posting closes', async () => {
      const open = build();
      const [a, s] = [await signIn(open.app), await signIn(open.app)];
      expect((await post(open.app, a.token, { key: 'pre-key-org-replay' })).status).toBe(201);
      expect((await post(open.app, s.token, { key: 'pre-key-suspended' })).status).toBe(201);
      await unverifiedOrganisation(a.user);
      await mongoose.model('User').updateOne({ _id: s.user._id }, { standing: 'suspended' });

      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: {}, photoSlots });
      await listen(app);
      const release = fillEveryPlace(photoSlots);
      const orgRetry = stalled(a.token, 'pre-key-org-replay');
      const suspendedRetry = stalled(s.token, 'pre-key-suspended');
      const [orgRes, suspendedRes] = [
        await within(orgRetry.response),
        await within(suspendedRetry.response),
      ];
      orgRetry.req.destroy();
      suspendedRetry.req.destroy();
      expect(orgRes).toEqual({
        status: 403,
        body: { error: { code: 'ORGANIZATION_NOT_VERIFIED' } },
      });
      expect(suspendedRes).toEqual({ status: 403, body: { error: { code: 'ACCOUNT_SUSPENDED' } } });
      release();
      expect(photoSlots.pendingByUser()).toEqual({});
      expect(await Donation.countDocuments()).toBe(2);
    });

    it('still re-checks eligibility once the body has arrived', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ photoSlots });
      const a = await signIn(app);
      const orgId = await unverifiedOrganisation(a.user);
      await Organization.collection.updateOne(
        { _id: orgId },
        { $set: { 'verification.status': 'verified' } },
      );
      await listen(app);
      const body = multipart();
      const upload = rawPost(a.token, {
        send: body.subarray(0, 100),
        declaredLength: body.length,
        key: 'pre-key-recheck',
      });
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1)); // admitted
      await Organization.collection.updateOne(
        { _id: orgId },
        { $set: { 'verification.status': 'pending' } },
      );
      upload.req.end(body.subarray(100));
      expect(await within(upload.response)).toEqual({
        status: 403,
        body: { error: { code: 'ORGANIZATION_NOT_VERIFIED' } },
      });
      await vi.waitFor(() => expect(photoSlots.pendingByUser()).toEqual({}));
      await expectNothingStored();
    });

    it('a database failure in the check fails with 500 before the upload, taking no place', async () => {
      const photoSlots = createPhotoSlots();
      const { app } = build({ declarations: {}, photoSlots });
      const a = await signIn(app);
      await listen(app);
      const release = fillEveryPlace(photoSlots);
      const exists = vi.spyOn(Donation, 'exists').mockRejectedValueOnce(new Error('db down'));
      try {
        const attempt = stalled(a.token, 'pre-key-db-down');
        const res = await within(attempt.response);
        attempt.req.destroy();
        expect(res).toEqual({ status: 500, body: { error: { code: 'INTERNAL_ERROR' } } });
        expect(exists).toHaveBeenCalledTimes(1);
      } finally {
        exists.mockRestore();
      }
      release();
      expectNotAdmitted(photoSlots);
      await expectNothingStored();
    });
  });

  it('posts from different donors share one processing slot, in arrival order', async () => {
    const photoSlots = createPhotoSlots({ maxActive: 1, maxPending: 6, queueTimeoutMs: 60_000 });
    const { app } = build({ photoSlots });
    const [a, b] = [await signIn(app), await signIn(app)];
    let release;
    holdProcessing = new Promise((resolve) => (release = resolve));

    const first = post(app, a.token, { photos: [png(), png()] }).then((res) => res);
    await vi.waitFor(() => expect(processing.active).toBe(1));
    const second = post(app, b.token).then((res) => res);
    await vi.waitFor(() => expect(photoSlots.stats()).toMatchObject({ pending: 2, queued: 1 }));
    release();

    const results = await Promise.all([first, second]);
    expect(results.map((res) => res.status)).toEqual([201, 201]);
    expect(processing.max).toBe(1); // never two photos decoding at once, across both donors
    expect(storage.files.size).toBe(3);
    expect(photoSlots.stats()).toMatchObject({ pending: 0, active: 0, queued: 0 });
  });

  describe('upload deadline', () => {
    const DEADLINE = 300;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const TIMED_OUT = { status: 400, body: { error: { code: 'UPLOAD_TIMEOUT' } } };
    /** A post whose upload stalls: only the first 200 bytes of its body are ever sent. */
    const stalledPost = (token, key = 'c1-stalled') => {
      const body = multipart();
      return rawPost(token, { send: body.subarray(0, 200), declaredLength: body.length, key });
    };

    it('is 120 s by default', () => {
      expect(UPLOAD_DEADLINE_MS).toBe(120_000);
    });

    it('clears its timer once the body has arrived, or once the connection closes', () => {
      vi.useFakeTimers();
      try {
        for (const stopBy of ['req end', 'res close']) {
          const req = new EventEmitter();
          const res = new EventEmitter();
          const next = vi.fn();
          uploadDeadline(1_000, logger)(req, res, next);
          expect(next).toHaveBeenCalledTimes(1);
          expect(vi.getTimerCount()).toBe(1);
          if (stopBy === 'req end') req.emit('end');
          else res.emit('close');
          expect(vi.getTimerCount()).toBe(0);
        }
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops feeding the upload parser at the deadline, so a late body cannot complete the post', async () => {
      const req = new PassThrough(); // the request body
      const parser = new PassThrough(); // stands in for multer's busboy, which `req` is piped into
      const received = [];
      let parserEnded = false;
      parser.on('data', (chunk) => received.push(String(chunk)));
      parser.on('end', () => (parserEnded = true));
      const res = Object.assign(new EventEmitter(), {
        headersSent: false,
        set: vi.fn(),
        status: vi.fn(() => res),
        json: vi.fn(),
      });
      uploadDeadline(20, logger)(req, res, () => req.pipe(parser));
      req.write('early');
      await vi.waitFor(() => expect(received).toEqual(['early']));
      await vi.waitFor(() => expect(res.status).toHaveBeenCalledWith(400));

      // The rest of the body arrives after the 400, before the connection is closed.
      req.end('late');
      await sleep(50);
      expect(received).toEqual(['early']);
      expect(parserEnded).toBe(false); // multer never sees a complete body, so never succeeds
    });

    it('after a timeout the last step ends the work but passes nothing on (400 already sent)', () => {
      const error = new Error('Request closed');
      const next = vi.fn();
      const timedOut = { uploadTimedOut: true, endAdmission: vi.fn() };
      endAdmissionOnError(error, timedOut, {}, next);
      expect(timedOut.endAdmission).toHaveBeenCalledTimes(1);
      expect(next).not.toHaveBeenCalled();

      const failed = { endAdmission: vi.fn() };
      endAdmissionOnError(error, failed, {}, next);
      expect(failed.endAdmission).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(error);
    });

    it('an upload that runs past the deadline gets 400, is never processed and stores nothing', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 2 });
      const { app } = build({ photoSlots, uploadDeadlineMs: DEADLINE });
      const { token } = await signIn(app);
      await listen(app);

      const started = Date.now();
      const { response } = stalledPost(token);
      expect(await within(response)).toEqual(TIMED_OUT);
      expect(Date.now() - started).toBeGreaterThanOrEqual(DEADLINE - 20);
      expect(processing.max).toBe(0);
      await expectNothingStored();
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { event: 'donation_upload_timeout', deadlineMs: DEADLINE },
        'Donation photo upload timed out',
      );
    });

    it('after a timeout the place is freed exactly once, and the next valid post succeeds', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 2 });
      const { app } = build({ photoSlots, uploadDeadlineMs: DEADLINE });
      const { token } = await signIn(app);
      await listen(app);
      const other = photoSlots.tryEnter('another-donor'); // a second admitted post, so a double free would show

      const { response } = stalledPost(token);
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(2));
      expect(await within(response)).toEqual(TIMED_OUT);
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1));
      await sleep(DEADLINE);
      expect(photoSlots.stats().pending).toBe(1); // freed once, not twice

      // `other` still holds one of the two places: this post is admitted only because the
      // timed-out post's place was freed.
      const next = await within(rawPost(token, { key: 'c1-after-timeout' }).response);
      expect(next.status).toBe(201);
      expect(await Donation.countDocuments()).toBe(1);
      other();
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });

    it('a slow upload that finishes within the deadline succeeds', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 1 });
      const { app } = build({ photoSlots, uploadDeadlineMs: 1_000 });
      const { token } = await signIn(app);
      await listen(app);

      // The body arrives in five pieces over ~400 ms, well inside the 1 s deadline.
      const body = multipart();
      const { req, response } = rawPost(token, {
        send: body.subarray(0, 1),
        declaredLength: body.length,
      });
      const step = Math.ceil(body.length / 4);
      for (let at = 1; at < body.length; at += step) {
        await sleep(100);
        req.write(body.subarray(at, Math.min(at + step, body.length)));
      }
      req.end();
      const res = await within(response);
      expect(res.status).toBe(201);
      expect(logger.warn).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });

    it('covers only the upload: a slow step before admission and slow processing after it do not trip it', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 1 });
      // Before admission: as `authenticate` or the upload limiter taking longer than the deadline.
      const uploadLimiter = (req, res, next) => setTimeout(next, DEADLINE + 200);
      const { app } = build({ photoSlots, uploadLimiter, uploadDeadlineMs: DEADLINE });
      const { token } = await signIn(app);
      await listen(app);
      // After the upload: processing held for longer than the deadline.
      let release;
      holdProcessing = new Promise((resolve) => (release = resolve));

      const { response } = rawPost(token); // the whole body is sent at once
      await vi.waitFor(() => expect(processing.active).toBe(1));
      await sleep(DEADLINE + 200);
      release();
      const res = await within(response);
      expect(res.status).toBe(201);
      expect(logger.warn).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });

    it('a retry with the same Idempotency-Key after a timeout creates the listing once', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 1 });
      const { app } = build({ photoSlots, uploadDeadlineMs: DEADLINE });
      const { token } = await signIn(app);
      await listen(app);
      const key = 'c1-timeout-retry';
      const auditsBefore = auditLog.length;

      // The first attempt stalls and times out: nothing is recorded under its key.
      expect(await within(stalledPost(token, key).response)).toEqual(TIMED_OUT);
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
      await expectNothingStored();
      expect(auditLog.length).toBe(auditsBefore);

      // The retry sends the same request in full with the same key.
      const retry = await within(rawPost(token, { key }).response);
      expect(retry.status).toBe(201);
      expect(retry.body.replayed).toBe(false);
      expect(await Donation.countDocuments()).toBe(1);
      expect(await Donation.countDocuments({ idempotencyKey: key })).toBe(1);
      expect(storage.files.size).toBe(1); // one photo, stored once
      expect(retry.body.donation.photos).toHaveLength(1);
      const created = auditLog
        .slice(auditsBefore)
        .filter((entry) => entry.action === 'donation.created');
      expect(created).toHaveLength(1);
      expect(auditLog.length - auditsBefore).toBe(1); // no other audit entry either
      expect(await AuditLog.countDocuments({ entity: 'donation' })).toBe(0); // test audit only

      // A further retry replays the same listing; still one donation, one photo, one audit.
      const again = await within(rawPost(token, { key }).response);
      expect([again.status, again.body.replayed, again.body.donation.id]).toEqual([
        200,
        true,
        retry.body.donation.id,
      ]);
      expect(await Donation.countDocuments()).toBe(1);
      expect(storage.files.size).toBe(1);
      expect(auditLog.length - auditsBefore).toBe(1);
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });

    it('a router built without a logger still times out safely', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 1 });
      const { app } = build({ photoSlots, uploadDeadlineMs: DEADLINE, withRouterLogger: false });
      const { token } = await signIn(app);
      await listen(app);

      expect(await within(stalledPost(token).response)).toEqual(TIMED_OUT);
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
      expect(logger.warn).not.toHaveBeenCalled(); // the router's own no-op logger was used
      await expectNothingStored();
      expect((await within(rawPost(token, { key: 'c1-no-logger-after' }).response)).status).toBe(
        201,
      );
    });

    it('a client that disconnects during the upload frees its place once; the deadline then does nothing', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 2 });
      const { app } = build({ photoSlots, uploadDeadlineMs: DEADLINE });
      const { token } = await signIn(app);
      await listen(app);
      const other = photoSlots.tryEnter('another-donor');

      const { req } = stalledPost(token);
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(2));
      req.destroy(); // the client gives up before the deadline
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(1));
      await sleep(DEADLINE + 100); // past the deadline: its timer was cleared
      expect(photoSlots.stats().pending).toBe(1);
      expect(processing.max).toBe(0);
      await expectNothingStored();
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled(); // a disconnect is not a timeout
      other();
    });

    it('a timeout closes only its own connection: another post on the same server completes', async () => {
      const photoSlots = createPhotoSlots({ maxPending: 2 });
      const { app } = build({ photoSlots, uploadDeadlineMs: DEADLINE });
      const [a, b] = [await signIn(app), await signIn(app)];
      await listen(app);
      // The other post is held in processing until after the stalled one has timed out.
      let release;
      holdProcessing = new Promise((resolve) => (release = resolve));

      const otherPost = rawPost(b.token, { key: 'c1-unrelated' });
      await vi.waitFor(() => expect(processing.active).toBe(1));
      const stalled = stalledPost(a.token);
      expect(await within(stalled.response)).toEqual(TIMED_OUT);
      release();
      const res = await within(otherPost.response);
      expect(res.status).toBe(201);
      await vi.waitFor(() => expect(photoSlots.stats().pending).toBe(0));
    });
  });
});

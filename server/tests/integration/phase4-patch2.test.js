import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { signIn, api } from '../helpers/phase3.js';
import { CLIENT_ORIGIN, testConfig } from '../helpers/auth.js';
import { createApp } from '../../src/app.js';
import { createMemoryStorage } from '../../src/config/storage.js';
import { buildAuditEntry } from '../../src/modules/audit/audit.service.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { FoodSafetyRule } from '../../src/modules/foodSafety/foodSafetyRule.model.js';
import { Donation } from '../../src/modules/donations/donation.model.js';
import { USE_BY_CUTOFF } from '../../src/modules/donations/donation.domain.js';

// Verifies integration patch 2 (PHASE-4-PLAN §15) with the real app wiring.
let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-patch2');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 4,
  0, 0, 0, 4, 8, 2, 0, 0, 0, 0, 0, 0, 0,
]);
const deps = () => {
  const store = createMemoryStorage();
  return {
    photoStore: store,
    processPhoto: async (p) => ({ ...p, extension: 'png' }),
    useByCutoff: USE_BY_CUTOFF,
  };
};

const HOUR = 3_600_000;
/** `YYYY-MM-DD` in Asia/Kolkata, `days` from now. */
const istDate = (days) =>
  new Date(Date.now() + 5.5 * HOUR + days * 24 * HOUR).toISOString().slice(0, 10);
/**
 * A request that passes the schema, eligibility, service-area and photo checks, so the first
 * refusal that can apply is the declaration version. The app uses the real clock.
 */
function validData({ version = '2026-12-v1', packaged = {}, storage = 'room_temperature' } = {}) {
  const now = Date.now();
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
          useBy: istDate(5),
          labelStorage: 'room_temperature',
          batchNumber: 'B12',
          unopened: true,
          storedAsLabelled: true,
          ...packaged,
        },
      },
    ],
    servings: 10,
    estKg: 2,
    storage,
    safeUntil: new Date(now + 6 * HOUR).toISOString(),
    pickupWindow: {
      start: new Date(now + HOUR).toISOString(),
      end: new Date(now + 3 * HOUR).toISOString(),
    },
    location: { lat: 30.6845, lng: 76.6654 },
    address: { line1: 'CEC Landran', city: 'Mohali', state: 'Punjab', postalCode: '140307' },
    declaration: { accepted: true, version },
  };
}
const postDonation = (app, token, data) =>
  request(app)
    .post('/api/v1/donations')
    .set('Authorization', `Bearer ${token}`)
    .field('data', JSON.stringify(data))
    .attach('photos', PNG, 'p.png');
const codesOf = (res) => (res.body.error?.details ?? []).map((d) => `${d.path}:${d.code}`);
/** Nothing written: no listing, no photo, no audit entry (sign-in itself is not audited here). */
async function expectNothingStored(store) {
  expect(await Donation.countDocuments()).toBe(0);
  expect(await AuditLog.countDocuments({ entity: 'donation' })).toBe(0);
  expect(store.files.size).toBe(0);
}

describe('patch 2: donation routes in app.js', () => {
  it('does not mount /donations without a photo pipeline and cut-off policy', async () => {
    const app = createApp({ config: testConfig() });
    const { token } = await signIn(app);
    expect((await api(app, token).get('/donations/mine')).status).toBe(404);
  });

  it('fails closed when mounted: the real 2026-12-v1 declaration, but no active rule, so a valid post is refused', async () => {
    const d = deps();
    const app = createApp({ config: testConfig(), donations: d });
    const { token } = await signIn(app);
    expect((await api(app, token).get('/donations/mine')).status).toBe(200);
    const res = await postDonation(app, token, validData());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(codesOf(res)).toEqual(['items:SAFETY_RULE_MISSING']);
    await expectNothingStored(d.photoStore);
  });

  it('ignores an injected declaration map: only photoStore, processPhoto and useByCutoff are taken', async () => {
    // If app.js passed this through, the fixture version would be accepted.
    const d = {
      ...deps(),
      declarationVersions: { 'fixture-v1': 'Injected text' },
      nodeEnv: 'test',
    };
    // An active rule in the in-memory test database (tests only), so the post gets past the
    // check before admission and its declaration version is checked against the real map.
    await FoodSafetyRule.collection.insertOne({ active: true });
    const app = createApp({ config: testConfig(), donations: d });
    const { token } = await signIn(app);
    const res = await postDonation(app, token, validData({ version: 'fixture-v1' }));
    expect(res.status).toBe(400);
    expect(codesOf(res)).toEqual(['declaration.version:DECLARATION_VERSION_INVALID']);
    await expectNothingStored(d.photoStore);
  });

  it.each([
    ['an unknown declaration version', {}, 'items:SAFETY_RULE_MISSING'],
    [
      'a Use-by date already passed',
      { packaged: { useBy: istDate(-1) } },
      'items:SAFETY_RULE_MISSING',
    ],
    [
      'a label storage that does not match',
      { packaged: { labelStorage: 'refrigerated' } },
      'items:SAFETY_RULE_MISSING',
    ],
    [
      'Best Before only, no Use-by date',
      { packaged: { useBy: undefined, bestBefore: istDate(5) } },
      // Posting is closed (no active rule), so the post is refused before its body is read
      // (PHASE-4 §6); the Use-by rule itself is tested with posting open in donations.test.js.
      'items:SAFETY_RULE_MISSING',
    ],
  ])(
    'refuses %s through app.js with an exact code, storing nothing',
    async (_label, opts, code) => {
      const d = deps();
      const app = createApp({ config: testConfig(), donations: d });
      const { token } = await signIn(app);
      const res = await postDonation(app, token, validData({ version: 'not-approved', ...opts }));
      expect(res.status).toBe(400);
      expect(codesOf(res)).toEqual([code]);
      await expectNothingStored(d.photoStore);
    },
  );

  it('allows the Idempotency-Key header in a cross-origin preflight for POST /donations', async () => {
    const app = createApp({ config: testConfig(), donations: deps() });
    const res = await request(app)
      .options('/api/v1/donations')
      .set('Origin', CLIENT_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Authorization, Idempotency-Key');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(CLIENT_ORIGIN);
    expect(res.headers['access-control-allow-headers'].toLowerCase()).toContain('idempotency-key');
  });

  it('protects every mounted route: 401 without a token, 403 for other roles', async () => {
    const app = createApp({ config: testConfig(), donations: deps() });
    expect((await request(app).get('/api/v1/donations/mine')).status).toBe(401);
    expect((await request(app).post('/api/v1/donations')).status).toBe(401);
    for (const role of ['ngo', 'volunteer', 'admin']) {
      const { token } = await signIn(app, { role });
      expect((await api(app, token).get('/donations/mine')).status, role).toBe(403);
    }
  });

  it('applies the shared per-user upload budget to POST /donations', async () => {
    const app = createApp({
      config: testConfig({ RATE_LIMIT_UPLOADS_PER_USER: '2' }),
      donations: deps(),
    });
    const { token } = await signIn(app);
    const send = () =>
      request(app)
        .post('/api/v1/donations')
        .set('Authorization', `Bearer ${token}`)
        .field('data', '{}')
        .attach('photos', PNG, 'p.png');
    const responses = [];
    for (let i = 0; i < 3; i += 1) responses.push(await send());
    // The first two reach the handler (an empty body is a validation error) and use the budget;
    // the third is refused by the limiter before the handler, with its exact code.
    expect(responses.map((r) => r.status)).toEqual([400, 400, 429]);
    expect(responses.slice(0, 2).map((r) => r.body.error.code)).toEqual([
      'VALIDATION_ERROR',
      'VALIDATION_ERROR',
    ]);
    expect(responses[2].body).toEqual({ error: { code: 'RATE_LIMITED' } });
  });

  it('accepts the donation audit actions in the real audit service', () => {
    for (const action of ['donation.created', 'donation.cancelled']) {
      expect(() =>
        buildAuditEntry({ action, entity: 'donation', entityId: 'x'.repeat(24), ip: '127.0.0.1' }),
      ).not.toThrow();
    }
    expect(() =>
      buildAuditEntry({
        action: 'donation.cancelled',
        entity: 'donation',
        entityId: 'a',
        ip: 'system',
      }),
    ).toThrow();
  });
});

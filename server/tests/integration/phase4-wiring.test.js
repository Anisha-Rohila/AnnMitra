import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { signIn, api } from '../helpers/phase3.js';
import { testConfig } from '../helpers/auth.js';
import { createApp } from '../../src/app.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { Donation } from '../../src/modules/donations/donation.model.js';
import { createDonationDependencies } from '../../src/modules/donations/donationDependencies.js';
import { STORAGE_NAMESPACES } from '../../src/config/storage.js';

// Prepared server.js wiring (PHASE-4-PLAN §40): the exact composition server.js would use.
let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-wiring');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

const HOUR = 3_600_000;
const istDate = (days) =>
  new Date(Date.now() + 5.5 * HOUR + days * 24 * HOUR).toISOString().slice(0, 10);
function validData() {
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
        },
      },
    ],
    servings: 10,
    estKg: 2,
    storage: 'room_temperature',
    safeUntil: new Date(now + 6 * HOUR).toISOString(),
    pickupWindow: {
      start: new Date(now + HOUR).toISOString(),
      end: new Date(now + 3 * HOUR).toISOString(),
    },
    location: { lat: 30.6845, lng: 76.6654 },
    address: { line1: 'CEC Landran', city: 'Mohali', state: 'Punjab', postalCode: '140307' },
    declaration: { accepted: true, version: '2026-12-v1' },
  };
}

describe('server.js donation wiring (prepared)', () => {
  it('server.js passes exactly createDonationDependencies(config) as donations', () => {
    const src = readFileSync(new URL('../../src/server.js', import.meta.url), 'utf8');
    expect(src).toMatch(/donations: createDonationDependencies\(config\)/);
  });

  it('uses the approved cut-off and a store separate from certificate documents', () => {
    const config = testConfig();
    const deps = createDonationDependencies(config);
    expect(deps.useByCutoff).toBe('start_of_day');
    expect(Object.keys(deps).sort()).toEqual(['photoStore', 'processPhoto', 'useByCutoff']);
    expect(STORAGE_NAMESPACES['donation-photos'].cloudinaryFolder).toBe('annmitra/donation-photos');
  });

  it('mounts the routes, still refuses a valid post with a real photo, and stores nothing', async () => {
    const deps = createDonationDependencies(testConfig());
    const app = createApp({ config: testConfig(), donations: deps });
    const { token } = await signIn(app);
    expect((await api(app, token).get('/donations/mine')).status).toBe(200);
    const photo = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();
    const res = await request(app)
      .post('/api/v1/donations')
      .set('Authorization', `Bearer ${token}`)
      .field('data', JSON.stringify(validData()))
      .attach('photos', photo, 'p.jpg');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: 'declaration.version', code: 'DECLARATION_VERSION_INVALID' },
    ]);
    expect(await Donation.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments({ entity: 'donation' })).toBe(0);
    expect(deps.photoStore.files.size).toBe(0);
  });

  it('exposes no donation route without a token', async () => {
    const app = createApp({
      config: testConfig(),
      donations: createDonationDependencies(testConfig()),
    });
    for (const path of ['/api/v1/donations/mine', '/api/v1/donations/000000000000000000000000']) {
      expect((await request(app).get(path)).status, path).toBe(401);
    }
    expect((await request(app).post('/api/v1/donations')).status).toBe(401);
  });
});

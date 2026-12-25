import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import pino from 'pino';
import sharp from 'sharp';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { signIn, api } from '../helpers/phase3.js';
import { testConfig } from '../helpers/auth.js';
import { createApp } from '../../src/app.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { Donation } from '../../src/modules/donations/donation.model.js';
import { createDonationDependencies } from '../../src/modules/donations/donationDependencies.js';
import { UPLOAD_DEADLINE_MS } from '../../src/modules/donations/donation.routes.js';
import { STORAGE_NAMESPACES } from '../../src/config/storage.js';

// Prepared server.js wiring (PHASE-4-PLAN §40): the exact composition server.js would use.
let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-wiring');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

/**
 * One of the donor's listings already stored under `key`. Posting is closed in the real app (no
 * active rule), so only a retry of such a listing gets past the check before admission (PHASE-4 §6).
 */
const storedListing = (donor, key) =>
  Donation.collection.insertOne({ donor: donor._id, idempotencyKey: key, status: 'listed' });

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
  it('server.js passes exactly createDonationDependencies(config) as donations, and closes its photo limits on shutdown', () => {
    const src = readFileSync(new URL('../../src/server.js', import.meta.url), 'utf8');
    expect(src).toMatch(/const donations = createDonationDependencies\(config\);/);
    expect(src).toMatch(/createApp\(\{[^}]*\n\s+donations,\n/);
    // C1: new and waiting photo posts are refused before the server stops accepting connections.
    expect(src.indexOf('donations.photoSlots.close();')).toBeGreaterThan(-1);
    expect(src.indexOf('donations.photoSlots.close();')).toBeLessThan(
      src.indexOf('closeGracefully({'),
    );
  });

  it('uses the approved cut-off and a store separate from certificate documents', () => {
    const config = testConfig();
    const deps = createDonationDependencies(config);
    expect(deps.useByCutoff).toBe('start_of_day');
    expect(Object.keys(deps).sort()).toEqual([
      'photoSlots',
      'photoStore',
      'processPhoto',
      'useByCutoff',
    ]);
    // C1: a fresh set of photo limits (PHOTO_SLOT_LIMITS), nothing admitted yet.
    expect(deps.photoSlots.stats()).toEqual({ pending: 0, active: 0, queued: 0, closed: false });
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
    // The real 2026-12-v1 declaration exists, but no rule is active: refused before admission.
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ path: 'items', code: 'SAFETY_RULE_MISSING' }]);
    expect(await Donation.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments({ entity: 'donation' })).toBe(0);
    expect(deps.photoStore.files.size).toBe(0);
  });

  it('passes its logger to the donation router: a real upload timeout logs exactly one warning', async () => {
    const logger = pino({ level: 'silent' });
    const warn = vi.spyOn(logger, 'warn');
    const deps = createDonationDependencies(testConfig());
    const app = createApp({ config: testConfig(), logger, donations: deps });
    const { token, user } = await signIn(app);
    await storedListing(user, 'wiring-timeout-key');
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    // Shorten only the route's own 120 s upload deadline; every other timer runs as normal.
    const realSetTimeout = globalThis.setTimeout;
    const timers = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation((fn, ms, ...args) =>
        realSetTimeout(fn, ms === UPLOAD_DEADLINE_MS ? 50 : ms, ...args),
      );
    try {
      const response = new Promise((resolve) => {
        const req = http.request({
          host: '127.0.0.1',
          port: server.address().port,
          method: 'POST',
          path: '/api/v1/donations',
          agent: false,
          headers: {
            Authorization: `Bearer ${token}`,
            'Idempotency-Key': 'wiring-timeout-key',
            'Content-Type': 'multipart/form-data; boundary=wiring',
            'Content-Length': 100_000, // only the first part ever arrives: the upload stalls
          },
        });
        req.on('response', (res) => {
          let text = '';
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, text }));
        });
        req.on('error', (error) => resolve({ error: error.code }));
        req.write('--wiring\r\nContent-Disposition: form-data; name="data"\r\n\r\n{');
      });
      const res = await response;
      expect(res.status).toBe(400);
      expect(JSON.parse(res.text)).toEqual({ error: { code: 'UPLOAD_TIMEOUT' } });
      expect(timers).toHaveBeenCalledWith(expect.any(Function), UPLOAD_DEADLINE_MS);
      await vi.waitFor(() => expect(deps.photoSlots.stats().pending).toBe(0));
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        { event: 'donation_upload_timeout', deadlineMs: UPLOAD_DEADLINE_MS },
        'Donation photo upload timed out',
      );
      expect(await Donation.countDocuments()).toBe(1); // only the stored listing
    } finally {
      timers.mockRestore();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('applies the default 2-per-donor limit and logs the refusal through the app logger', async () => {
    const logger = pino({ level: 'silent' });
    const warn = vi.spyOn(logger, 'warn');
    const deps = createDonationDependencies(testConfig());
    const app = createApp({ config: testConfig(), logger, donations: deps });
    const { user, token } = await signIn(app);
    await storedListing(user, 'wiring-per-donor-key');
    // Two posts of this donor already in progress, as if still uploading.
    const held = [
      deps.photoSlots.tryEnter(String(user._id)),
      deps.photoSlots.tryEnter(String(user._id)),
    ];
    try {
      const res = await request(app)
        .post('/api/v1/donations')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', 'wiring-per-donor-key')
        .field('data', '{}');
      expect([res.status, res.body]).toEqual([429, { error: { code: 'RATE_LIMITED' } }]);
      expect(warn).toHaveBeenCalledWith(
        { event: 'donation_upload_per_user_limit' },
        expect.any(String),
      );
      expect(deps.photoSlots.stats().pending).toBe(2);
      expect(await Donation.countDocuments()).toBe(1); // only the stored listing
    } finally {
      held.forEach((leave) => leave());
    }
    expect(deps.photoSlots.pendingByUser()).toEqual({});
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

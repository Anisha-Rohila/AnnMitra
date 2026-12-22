import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { signIn } from '../helpers/phase3.js';
import { createMemoryStorage } from '../../src/config/storage.js';
import { Donation } from '../../src/modules/donations/donation.model.js';
import { USE_BY_CUTOFF } from '../../src/modules/donations/donation.domain.js';
import { createDonationService } from '../../src/modules/donations/donation.service.js';
import { createDonationRouter } from '../../src/modules/donations/donation.routes.js';
import { createSharpPhotoProcessor } from '../../src/modules/donations/sharpPhotoProcessor.js';

/*
 * End to end with the real photo pipeline (PHASE-4-PLAN §40): the donation router and service
 * with `createSharpPhotoProcessor()`, as `server.js` would pass it. Test-only declaration and
 * rule, injected into the service; production has neither, and `server.js` is not wired.
 */
const NOW = new Date('2026-12-21T06:00:00.000Z');
const VERSION = 'test-fixture-v1';
const rule = {
  _id: new mongoose.Types.ObjectId(),
  category: 'packaged_sealed',
  storage: 'room_temperature',
  basis: 'label_use_by_date',
  version: 1,
  active: true,
  citations: [{ source: 'Fixture', provision: 'Reg 1', publishedOn: '2020-01-01', binding: true }],
};

let stop;
let storage;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-real-photos');
});
afterAll(() => stop());
beforeEach(async () => {
  await clearDatabase();
  await Donation.createIndexes();
  storage = createMemoryStorage();
});

function build() {
  const donations = createDonationService({
    audit: async () => {},
    photoStore: storage,
    processPhoto: createSharpPhotoProcessor(),
    activeRules: async () => [rule],
    useByCutoff: USE_BY_CUTOFF,
    getPilot: async () => ({}),
    declarationVersions: { [VERSION]: 'Fixture text (tests only).' },
    nodeEnv: 'test',
    now: () => NOW,
    logger: { error: () => {}, info: () => {} },
  });
  return buildTestApp({
    mountApiV1: (router, { authenticate }) => {
      router.use('/donations', createDonationRouter({ authenticate, donations, now: () => NOW }));
    },
  }).app;
}

const data = {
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
  safeUntil: '2026-12-22T12:00:00.000Z',
  pickupWindow: { start: '2026-12-21T08:00:00.000Z', end: '2026-12-21T12:00:00.000Z' },
  location: { lat: 30.6845, lng: 76.6654 },
  address: { line1: 'CEC Landran', city: 'Mohali', state: 'Punjab', postalCode: '140307' },
  declaration: { accepted: true, version: VERSION },
};

const post = (app, token, photo) =>
  request(app)
    .post('/api/v1/donations')
    .set('Authorization', `Bearer ${token}`)
    .field('data', JSON.stringify(data))
    .attach('photos', photo, 'photo.jpg');

describe('donation photos through the real sharp pipeline', () => {
  it('stores a re-encoded copy with no EXIF or GPS, upright', async () => {
    const photo = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#808080' },
    })
      .jpeg()
      .withExif({
        IFD0: { Make: 'FIXTURE-CAMERA' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '30/1 54/1 0/1' },
      })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect(photo.includes(Buffer.from('FIXTURE-CAMERA'))).toBe(true);

    const app = build();
    const { token } = await signIn(app);
    const res = await post(app, token, photo);
    expect(res.status).toBe(201);
    expect(storage.files.size).toBe(1);
    const [stored] = storage.files.values();
    const meta = await sharp(stored).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 20, 40]);
    expect([meta.exif, meta.orientation]).toEqual([undefined, undefined]);
    expect(stored.includes(Buffer.from('FIXTURE-CAMERA'))).toBe(false);
  });

  it('refuses a JPEG whose image data is cut short: 400 IMAGE_INVALID, nothing stored', async () => {
    const good = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        noise: { type: 'gaussian', mean: 128, sigma: 40 },
      },
    })
      .jpeg()
      .toBuffer();
    const sos = good.indexOf(Buffer.from([0xff, 0xda]));
    const scanStart = sos + 2 + good.readUInt16BE(sos + 2);
    const keep = Math.floor((good.length - scanStart) / 2);
    const cut = Buffer.concat([good.subarray(0, scanStart + keep), Buffer.from([0xff, 0xd9])]);

    const app = build();
    const { token } = await signIn(app);
    const res = await post(app, token, cut);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ path: 'photos', code: 'IMAGE_INVALID' }]);
    expect(storage.files.size).toBe(0);
    expect(await Donation.countDocuments()).toBe(0);
  });
});

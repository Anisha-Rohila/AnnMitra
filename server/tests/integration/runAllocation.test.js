import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { createUser } from '../helpers/auth.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { Donation } from '../../src/modules/donations/donation.model.js';
import { Offer } from '../../src/modules/offers/offer.model.js';
import {
  MANUAL_TASKS,
  parseManualArgs,
  runAllocationCli,
  runManualPass,
} from '../../src/scripts/runAllocation.js';

/*
 * The manual one-shot command (ADR-0016 §14). It reuses the Phase 5 functions; nothing
 * schedules it. Rules come from the database, where none is stored or active here, so every
 * allocation re-check fails closed.
 */

const T0 = new Date('2026-12-21T06:00:00.000Z');
const point = { type: 'Point', coordinates: [76.6654, 30.6845] };
const silent = { info() {}, error() {} };

async function listing(overrides = {}) {
  const donor = (await createUser({ role: 'donor' }))._id;
  const { insertedId } = await Donation.collection.insertOne({
    donor,
    items: [
      {
        name: 'Biscuit packets',
        category: 'packaged_sealed',
        diet: 'veg',
        quantity: { value: 10, unit: 'packets' },
        allergens: { status: 'declared', items: [] },
        ingredientFlags: {},
        packaged: {
          useBy: '2026-12-24',
          labelStorage: 'room_temperature',
          batchNumber: 'B1',
          unopened: true,
          storedAsLabelled: true,
        },
      },
    ],
    servings: 10,
    storage: 'room_temperature',
    safeUntil: new Date('2026-12-22T12:00:00Z'),
    pickupWindow: {
      start: new Date('2026-12-21T08:00:00Z'),
      end: new Date('2026-12-21T12:00:00Z'),
    },
    location: point,
    address: { line1: 'CEC', city: 'Mohali', state: 'Punjab', postalCode: '140307' },
    photos: [],
    declaration: { accepted: true, version: 'test-fixture-v1' },
    status: 'listed',
    allocationRound: 1,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  });
  return insertedId;
}

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase5-manual-run');
});
afterAll(async () => {
  await stop?.();
});
beforeEach(async () => {
  await clearDatabase();
  await Offer.createIndexes();
});

describe('argument parsing', () => {
  it('requires an explicit task; there is no default', () => {
    expect(parseManualArgs([]).error).toMatch(/Choose a task/);
    expect(parseManualArgs(['schedule']).error).toMatch(/Choose a task/);
    expect([...MANUAL_TASKS]).toEqual(['timeouts', 'allocate', 'expire', 'all']);
    expect(parseManualArgs(['expire'])).toEqual({ task: 'expire', limit: 100 });
    expect(parseManualArgs(['all', '--limit', '5'])).toEqual({ task: 'all', limit: 5 });
  });
  it.each([['--limit', '0'], ['--limit', 'x'], ['--loop']])('refuses %s %s', (...extra) => {
    expect(parseManualArgs(['all', ...extra]).error).toBeDefined();
  });
});

describe('CLI', () => {
  const streams = () => {
    const out = [];
    const err = [];
    return {
      out,
      err,
      stdout: { write: (t) => out.push(t) },
      stderr: { write: (t) => err.push(t) },
    };
  };

  it('refuses to run with NODE_ENV=production and touches nothing', async () => {
    const s = streams();
    const code = await runAllocationCli({
      argv: ['all'],
      env: { NODE_ENV: 'production' },
      loadEnv: () => {},
      ...s,
    });
    expect(code).toBe(1);
    expect(s.err.join('')).toMatch(/^Refused: NODE_ENV=production/);
    expect(s.out).toEqual([]);
  });

  it('refuses a missing task before reading the environment', async () => {
    const s = streams();
    let loaded = false;
    const code = await runAllocationCli({ argv: [], loadEnv: () => (loaded = true), ...s });
    expect(code).toBe(1);
    expect(loaded).toBe(false);
  });
});

describe('one manual pass (reuses the Phase 5 functions)', () => {
  it('allocate fails closed with no active rule: review_required, no offer', async () => {
    const id = await listing();
    const result = await runManualPass({
      task: 'allocate',
      limit: 10,
      logger: silent,
      now: () => T0,
    });
    expect(result.allocation).toMatchObject({ offered: 0, reviewRequired: 1, failed: 0 });
    expect((await Donation.findById(id).lean()).status).toBe('review_required');
    expect(await Offer.countDocuments()).toBe(0);
    const entry = await AuditLog.findOne({ action: 'donation.recheck_failed' }).lean();
    expect(entry.ip).toBe('system');
    expect(entry.actor).toBeUndefined();
  });

  it('expire expires due donations once (donation.expired, system)', async () => {
    const id = await listing({ status: 'unallocated' });
    const after = () => new Date('2026-12-23T00:00:00Z');
    const first = await runManualPass({ task: 'expire', limit: 10, logger: silent, now: after });
    expect(first.expiry).toMatchObject({ due: 1, expired: 1, failed: 0 });
    const second = await runManualPass({ task: 'expire', limit: 10, logger: silent, now: after });
    expect(second.expiry).toMatchObject({ due: 0, expired: 0 });
    expect((await Donation.findById(id).lean()).status).toBe('expired');
    expect(await AuditLog.countDocuments({ action: 'donation.expired' })).toBe(1);
  });

  it('timeouts on an empty database does nothing', async () => {
    expect(await runManualPass({ task: 'timeouts', limit: 10, logger: silent })).toEqual({
      timeouts: { offersExpired: 0, reviewRequired: 0 },
    });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import {
  NOTIFICATION_TYPE,
  POLL_INTERVAL_MS,
  canOfferTransition,
  canTransition,
} from '@annmitra/shared';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp, createUser } from '../helpers/auth.js';
import { api, signIn } from '../helpers/phase3.js';
import { recordAudit } from '../../src/modules/audit/audit.service.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { Donation } from '../../src/modules/donations/donation.model.js';
import { USE_BY_CUTOFF } from '../../src/modules/donations/donation.domain.js';
import { createDonationService } from '../../src/modules/donations/donation.service.js';
import { createExpireOne } from '../../src/modules/donations/expireOne.js';
import { Organization } from '../../src/modules/organizations/organization.model.js';
import { createAllocator } from '../../src/modules/offers/allocator.js';
import { Notification } from '../../src/modules/offers/notification.model.js';
import { notify } from '../../src/modules/offers/offer.domain.js';
import { Offer } from '../../src/modules/offers/offer.model.js';
import {
  createAdminAllocationRouter,
  createNotificationRouter,
  createOfferRouter,
} from '../../src/modules/offers/offer.routes.js';
import { createOfferService } from '../../src/modules/offers/offer.service.js';
import { createAllocationPass, createOfferTimeout } from '../../src/modules/offers/offerTimeout.js';
import { getSetting } from '../../src/modules/systemConfig/systemConfig.service.js';
import { holdForReview } from '../../src/modules/offers/safetyHold.js';

/*
 * Phase 5 (ADR-0016) against the in-memory **replica set** (tests/globalSetup.js), so every
 * transaction, conditional update and the partial unique index run on a real mongod.
 * Posting stays closed: donations are inserted directly, rules are in-process fixtures (none is
 * stored or activated), and the allocator and timeout are called directly (nothing is scheduled).
 */

const T0 = new Date('2026-12-21T06:00:00.000Z');
let clock = T0;
const now = () => clock;
const minutes = (n) => new Date(T0.getTime() + n * 60_000);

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
let rules = [fixtureRule];
const activeRules = async () => rules;

let auditFails = false;
const audit = async (entry, options) => {
  if (auditFails) throw new Error('audit failure');
  return recordAudit(entry, options);
};

const CENTER = { lat: 30.6845, lng: 76.6654 };
const point = ({ lat, lng }) => ({ type: 'Point', coordinates: [lng, lat] });
const ADDRESS = { line1: 'CEC Landran', city: 'Mohali', state: 'Punjab', postalCode: '140307' };

const allocator = createAllocator({
  audit,
  activeRules,
  getSetting,
  useByCutoff: USE_BY_CUTOFF,
  now,
});
const offerTimeout = createOfferTimeout({
  audit,
  activeRules: () => activeRules(),
  useByCutoff: USE_BY_CUTOFF,
  now,
});
const expireOne = createExpireOne({ audit });
const offers = createOfferService({ audit, activeRules, useByCutoff: USE_BY_CUTOFF, now });
const donations = createDonationService({
  photoStore: { put: async () => {}, get: async () => null, remove: async () => {} },
  processPhoto: async () => ({
    buffer: Buffer.alloc(0),
    mimeType: 'image/jpeg',
    width: 1,
    height: 1,
  }),
  useByCutoff: USE_BY_CUTOFF,
  audit,
  activeRules,
  now,
});

const { app } = buildTestApp({
  mountApiV1: (router, { authenticate }) => {
    router.use('/offers', createOfferRouter({ authenticate, offers }));
    router.use('/notifications', createNotificationRouter({ authenticate, offers }));
    router.use('/admin', createAdminAllocationRouter({ authenticate, offers }));
  },
});

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase5-allocation');
});
afterAll(async () => {
  await stop?.();
});
beforeEach(async () => {
  await clearDatabase();
  await Promise.all([
    Offer.createIndexes(),
    Notification.createIndexes(),
    Organization.createIndexes(),
  ]);
  await Donation.createIndexes();
  clock = T0;
  rules = [fixtureRule];
  auditFails = false;
});

/** A verified NGO about `km` north of the donation. */
async function ngo(km, overrides = {}) {
  const signed = await signIn(app, { role: 'ngo' });
  const org = await Organization.collection.insertOne({
    owner: signed.user._id,
    type: 'ngo',
    name: `NGO ${km}`,
    address: ADDRESS,
    location: point({ lat: CENTER.lat + km / 111, lng: CENTER.lng }),
    verification: { status: 'verified', documents: [] },
    acceptsTiers: ['human'],
    dietaryAccepts: [],
    ...overrides,
  });
  return { ...signed, orgId: org.insertedId };
}

async function listing(overrides = {}) {
  const donor = overrides.donor ?? (await createUser({ role: 'donor' }))._id;
  const doc = {
    donor,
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
    safeUntil: new Date('2026-12-22T12:00:00Z'),
    pickupWindow: {
      start: new Date('2026-12-21T08:00:00Z'),
      end: new Date('2026-12-21T12:00:00Z'),
    },
    location: point(CENTER),
    address: ADDRESS,
    photos: [],
    declaration: { accepted: true, version: 'test-fixture-v1' },
    status: 'listed',
    allocationRound: 1,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  };
  const { insertedId } = await Donation.collection.insertOne(doc);
  return insertedId;
}

const entries = (action) => AuditLog.find({ action }).lean();
const donationOf = (id) => Donation.findById(id).lean();
const offerOf = (id) => Offer.findById(id).lean();
const expectSystem = (entry) => {
  expect(entry.ip).toBe('system');
  expect(entry.actor).toBeUndefined();
};

describe('shared state machines (ADR-0016 §4–§5)', () => {
  it.each([
    ['listed', 'accepted', true],
    ['listed', 'review_required', true],
    ['listed', 'unallocated', true],
    ['review_required', 'listed', true],
    ['review_required', 'cancelled', true],
    ['review_required', 'expired', true],
    ['unallocated', 'cancelled', true],
    ['unallocated', 'expired', true],
    ['accepted', 'expired', true],
    ['accepted', 'cancelled', false],
    ['accepted', 'listed', false],
    ['unallocated', 'listed', false],
    ['review_required', 'accepted', false],
    ['expired', 'listed', false],
    ['cancelled', 'listed', false],
  ])('%s → %s is %s', (from, to, allowed) => {
    expect(canTransition(from, to)).toBe(allowed);
  });

  it('only an open offer has exits; accepted stays as history', () => {
    expect(canOfferTransition('open', 'closed_safety_review')).toBe(true);
    for (const final of ['accepted', 'declined', 'expired', 'withdrawn', 'closed_safety_review']) {
      expect(canOfferTransition(final, 'open')).toBe(false);
    }
    expect(POLL_INTERVAL_MS).toBe(15_000);
  });
});

describe('allocation step', () => {
  it('offers the best-scored verified NGO with R = N = 0.5, audited as a system action', async () => {
    const near = await ngo(1);
    await ngo(5);
    const id = await listing();
    const result = await allocator.allocateOne(id);
    expect(result.outcome).toBe('offered');
    const offer = await offerOf(result.offerId);
    expect(String(offer.organization)).toBe(String(near.orgId));
    expect(offer).toMatchObject({ status: 'open', allocationRound: 1, attempt: 1, tier: 'human' });
    expect(offer.factors.R).toBe(0.5);
    expect(offer.factors.N).toBe(0.5);
    expect(offer.expiresAt).toEqual(minutes(5));
    const [entry] = await entries('offer.created');
    expectSystem(entry);
    expect(entry.after).toMatchObject({ donationId: String(id), allocationRound: 1, attempt: 1 });
    expect(
      await Notification.countDocuments({
        user: near.user._id,
        type: NOTIFICATION_TYPE.OFFER_RECEIVED,
      }),
    ).toBe(1);
  });

  it('skips unverified, non-NGO, suspended, out-of-radius and diet-incompatible organisations', async () => {
    await ngo(1, { verification: { status: 'pending', documents: [] } });
    await ngo(1.5, { type: 'animal_shelter', acceptsTiers: ['animal'] });
    await ngo(2, { dietaryAccepts: ['non_veg'] });
    await ngo(50);
    const suspended = await ngo(2.5);
    await mongoose.connection
      .collection('users')
      .updateOne({ _id: suspended.user._id }, { $set: { standing: 'suspended' } });
    const id = await listing();
    expect(await allocator.allocateOne(id)).toEqual({
      outcome: 'unallocated',
      reason: 'no_eligible_ngo',
    });
  });

  it('no eligible NGO → unallocated (decision 14), audited once, admins notified, no retry', async () => {
    const admin = await createUser({ role: 'admin' });
    const id = await listing();
    expect((await allocator.allocateOne(id)).outcome).toBe('unallocated');
    expect((await allocator.allocateOne(id)).outcome).toBe('skipped');
    expect((await donationOf(id)).status).toBe('unallocated');
    const all = await entries('donation.unallocated');
    expect(all).toHaveLength(1);
    expectSystem(all[0]);
    expect(all[0].after).toMatchObject({ reason: 'no_eligible_ngo', allocationRound: 1 });
    expect(await Notification.countDocuments({ user: admin._id })).toBe(1);
  });

  it('a failed re-check moves listed → review_required with a system entry, exactly once', async () => {
    await ngo(1);
    const id = await listing();
    rules = [];
    expect((await allocator.allocateOne(id)).outcome).toBe('review_required');
    expect((await allocator.allocateOne(id)).outcome).toBe('skipped');
    const all = await entries('donation.recheck_failed');
    expect(all).toHaveLength(1);
    expectSystem(all[0]);
    expect(all[0].after).toMatchObject({ trigger: 'allocation', status: 'review_required' });
    expect(all[0].after.failedCodes).toContain('SAFETY_RULE_MISSING');
    expect(await Offer.countDocuments()).toBe(0);
  });

  it('several concurrent allocator calls open exactly one offer', async () => {
    await ngo(1);
    await ngo(2);
    const id = await listing();
    const results = await Promise.all(Array.from({ length: 6 }, () => allocator.allocateOne(id)));
    expect(results.filter((r) => r.outcome === 'offered')).toHaveLength(1);
    expect(await Offer.countDocuments({ status: 'open' })).toBe(1);
    expect(await entries('offer.created')).toHaveLength(1);
  });

  it('the database refuses a second open offer for a donation', async () => {
    const a = await ngo(1);
    const id = await listing();
    await allocator.allocateOne(id);
    await expect(
      Offer.create({
        donation: id,
        organization: a.orgId,
        recipientUser: a.user._id,
        allocationRound: 1,
        attempt: 2,
        score: 0.5,
        factors: { D: 0.5, C: 0.5, U: 0.5, R: 0.5, N: 0.5 },
        distanceKm: 1,
        expiresAt: minutes(5),
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('an audit failure rolls the whole step back (atomicity)', async () => {
    await ngo(1);
    const id = await listing();
    auditFails = true;
    await expect(allocator.allocateOne(id)).rejects.toThrow('audit failure');
    expect(await Offer.countDocuments()).toBe(0);
    expect(await Notification.countDocuments()).toBe(0);
    expect((await donationOf(id)).status).toBe('listed');
  });
});

describe('offer timeout and per-round attempts', () => {
  it('times out an open offer (offer.expired, system) and exhausts after 3 attempts', async () => {
    for (const km of [1, 2, 3, 4]) await ngo(km);
    const id = await listing();
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect((await allocator.allocateOne(id)).outcome).toBe('offered');
      clock = new Date(clock.getTime() + 5 * 60_000);
      const due = await offerTimeout.findDueOffers(10);
      expect(due).toHaveLength(1);
      expect(await offerTimeout.expireOffer(due[0]._id)).toBe('expired');
      expect(await offerTimeout.expireOffer(due[0]._id)).toBeNull();
    }
    const expired = await entries('offer.expired');
    expect(expired).toHaveLength(3);
    expired.forEach(expectSystem);
    expect(await allocator.allocateOne(id)).toEqual({
      outcome: 'unallocated',
      reason: 'attempts_exhausted',
    });
  });

  it('accept after the offer timed out gets 409', async () => {
    const a = await ngo(1);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    clock = minutes(6);
    const res = await api(app, a.token).post(`/offers/${offerId}/accept`).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OFFER_STATE_CONFLICT');
  });

  it('the manual pass times out and re-offers; it is a function, not a schedule', async () => {
    await ngo(1);
    await ngo(2);
    const id = await listing();
    const pass = createAllocationPass({ allocator, offerTimeout });
    expect(await pass()).toMatchObject({ offered: 1 });
    clock = minutes(5);
    expect(await pass()).toMatchObject({ offersExpired: 1, offered: 1 });
    expect(await Offer.countDocuments({ donation: id })).toBe(2);
  });
});

describe('accept and decline (ADR-0016 §5.3–§5.4)', () => {
  it('accepts: donation and offer accepted, audited with the user and IP, idempotent', async () => {
    const a = await ngo(1);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    const res = await api(app, a.token).post(`/offers/${offerId}/accept`).send({});
    expect(res.status).toBe(200);
    expect(res.body.offer.status).toBe('accepted');
    const again = await api(app, a.token).post(`/offers/${offerId}/accept`).send({});
    expect(again.status).toBe(200);
    const donation = await donationOf(id);
    expect(donation).toMatchObject({ status: 'accepted', acceptedOrganization: a.orgId });
    const all = await entries('offer.accepted');
    expect(all).toHaveLength(1);
    expect(String(all[0].actor)).toBe(String(a.user._id));
    expect(all[0].ip).not.toBe('system');
    expect(all[0].after.ruleVersions).toEqual([{ ruleId: String(fixtureRule._id), version: 1 }]);
  });

  it.each([
    ['an unverified email', 'EMAIL_NOT_VERIFIED', 'users', 'user', { isEmailVerified: false }],
    [
      'an organisation no longer verified',
      'ORGANIZATION_NOT_VERIFIED',
      'organizations',
      'orgId',
      { 'verification.status': 'pending' },
    ],
  ])(
    'an NGO owner with %s cannot accept (403 %s); nothing changes',
    async (_label, code, collection, key, set) => {
      const a = await ngo(1);
      const id = await listing();
      const { offerId } = await allocator.allocateOne(id);
      const notificationsBefore = await Notification.countDocuments();
      const target = key === 'user' ? a.user._id : a.orgId;
      await mongoose.connection.collection(collection).updateOne({ _id: target }, { $set: set });

      const res = await api(app, a.token).post(`/offers/${offerId}/accept`).send({});
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: { code } });
      expect((await offerOf(offerId)).status).toBe('open');
      expect((await donationOf(id)).status).toBe('listed');
      expect(await entries('offer.accepted')).toHaveLength(0);
      expect(await entries('donation.recheck_failed')).toHaveLength(0);
      expect(await Notification.countDocuments()).toBe(notificationsBefore);
    },
  );

  it('concurrent accepts of one offer change state once and write one entry', async () => {
    const a = await ngo(1);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => api(app, a.token).post(`/offers/${offerId}/accept`).send({})),
    );
    expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
    expect(await entries('offer.accepted')).toHaveLength(1);
    expect((await donationOf(id)).status).toBe('accepted');
  });

  it('a failed re-check at accept holds the donation in the same request (422, decision 17)', async () => {
    const a = await ngo(1);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    rules = [];
    const res = await api(app, a.token).post(`/offers/${offerId}/accept`).send({});
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SAFETY_RECHECK_FAILED');
    expect((await donationOf(id)).status).toBe('review_required');
    expect((await offerOf(offerId)).status).toBe('closed_safety_review');
    const [entry] = await entries('donation.recheck_failed');
    expect(String(entry.actor)).toBe(String(a.user._id));
    expect(entry.ip).not.toBe('system');
    expect(entry.after).toMatchObject({ trigger: 'offer_accept', closedOfferId: offerId });
    expect(await entries('offer.accepted')).toHaveLength(0);
    const retry = await api(app, a.token).post(`/offers/${offerId}/accept`).send({});
    expect(retry.status).toBe(409);
    expect(await entries('donation.recheck_failed')).toHaveLength(1);
  });

  it('decline validates the reason and note; the audit has the reason, never the note', async () => {
    const a = await ngo(1);
    await ngo(2);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    const client = api(app, a.token);
    const bad = await client.post(`/offers/${offerId}/decline`).send({ reason: 'spoiled' });
    expect(bad.status).toBe(400);
    for (const reason of ['other', 'quality_concern']) {
      const noNote = await client.post(`/offers/${offerId}/decline`).send({ reason, note: '  ' });
      expect(noNote.status).toBe(400);
      expect(noNote.body.error.details).toContainEqual({
        path: 'note',
        code: 'DECLINE_NOTE_REQUIRED',
      });
    }
    const long = await client
      .post(`/offers/${offerId}/decline`)
      .send({ reason: 'timing', note: 'x'.repeat(501) });
    expect(long.status).toBe(400);
    const ok = await client
      .post(`/offers/${offerId}/decline`)
      .send({ reason: 'quality_concern', note: 'Packaging looked damaged' });
    expect(ok.status).toBe(200);
    const [entry] = await entries('offer.declined');
    expect(entry.after.reason).toBe('quality_concern');
    expect(JSON.stringify(entry)).not.toContain('Packaging');
    expect(String(entry.actor)).toBe(String(a.user._id));
    // A quality concern changes nothing about the donation (decision 21).
    expect((await donationOf(id)).status).toBe('listed');
    expect(await entries('donation.recheck_failed')).toHaveLength(0);
    expect(
      (await client.post(`/offers/${offerId}/decline`).send({ reason: 'timing' })).status,
    ).toBe(200);
    expect(await entries('offer.declined')).toHaveLength(1);
  });

  it('a declined organisation is not offered again; the next attempt goes to another NGO', async () => {
    const a = await ngo(1);
    const b = await ngo(2);
    const id = await listing();
    const first = await allocator.allocateOne(id);
    await api(app, a.token)
      .post(`/offers/${first.offerId}/decline`)
      .send({ reason: 'no_capacity' });
    const second = await allocator.allocateOne(id);
    const offer = await offerOf(second.offerId);
    expect(String(offer.organization)).toBe(String(b.orgId));
    expect(offer.attempt).toBe(2);
  });
});

describe('privacy and authorisation (decision 18, P9)', () => {
  it('an NGO sees its own offers without scores; others get 404; admins see scores', async () => {
    const a = await ngo(1);
    const b = await ngo(2);
    const admin = await signIn(app, { role: 'admin' });
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    const mine = await api(app, a.token).get('/offers/mine');
    expect(mine.status).toBe(200);
    expect(mine.body.offers).toHaveLength(1);
    const text = JSON.stringify(mine.body);
    for (const secret of ['score', 'factors', 'attempt', 'rank', 'organization']) {
      expect(text).not.toContain(`"${secret}"`);
    }
    expect((await api(app, b.token).get(`/offers/${offerId}`)).status).toBe(404);
    expect((await api(app, b.token).post(`/offers/${offerId}/accept`).send({})).status).toBe(404);
    expect((await api(app, b.token).get(`/admin/allocation/donations/${id}`)).status).toBe(403);
    const donor = await signIn(app, { role: 'donor' });
    expect((await api(app, donor.token).get('/offers/mine')).status).toBe(403);
    const detail = await api(app, admin.token).get(`/admin/allocation/donations/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.offers[0]).toHaveProperty('score');
    expect(detail.body.offers[0].factors).toMatchObject({ R: 0.5, N: 0.5 });
  });

  it('notifications carry ids only and are not duplicated by a retried write', async () => {
    const a = await ngo(1);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    const entry = {
      user: a.user._id,
      type: NOTIFICATION_TYPE.OFFER_RECEIVED,
      ref: offerId,
      donation: id,
      offer: new mongoose.Types.ObjectId(offerId),
    };
    await notify([entry]);
    await notify([entry]);
    const res = await api(app, a.token).get('/notifications');
    expect(res.status).toBe(200);
    expect(res.body.notifications).toHaveLength(1);
    expect(Object.keys(res.body.notifications[0]).sort()).toEqual(
      ['createdAt', 'donationId', 'id', 'offerId', 'readAt', 'type'].sort(),
    );
    const read = await api(app, a.token).post(
      `/notifications/${res.body.notifications[0].id}/read`,
    );
    expect(read.status).toBe(200);
    const other = await signIn(app, { role: 'ngo' });
    expect(
      (await api(app, other.token).post(`/notifications/${res.body.notifications[0].id}/read`))
        .status,
    ).toBe(404);
  });

  it('admins may only view unallocated donations: no admin action route exists (decision 23)', async () => {
    const admin = await signIn(app, { role: 'admin' });
    const id = await listing({ status: 'unallocated', unallocatedAt: T0 });
    const list = await api(app, admin.token).get('/admin/allocation/donations?status=unallocated');
    expect(list.status).toBe(200);
    expect(list.body.donations.map((d) => d.id)).toEqual([String(id)]);
    expect(
      (await api(app, admin.token).post(`/admin/donations/${id}/relist`).send({})).status,
    ).toBe(409);
    expect(
      (await api(app, admin.token).get('/admin/allocation/donations?status=cancelled')).status,
    ).toBe(400);
    expect((await donationOf(id)).status).toBe('unallocated');
  });
});

describe('relisting and rounds (decisions 12–13, 19–20)', () => {
  it('admin relist needs review_required, a passing re-check and safeUntil ahead; increments the round', async () => {
    const admin = await signIn(app, { role: 'admin' });
    const ngoUser = await signIn(app, { role: 'ngo' });
    const id = await listing({ status: 'review_required', reviewRequiredAt: T0 });
    expect(
      (await api(app, ngoUser.token).post(`/admin/donations/${id}/relist`).send({})).status,
    ).toBe(403);
    rules = [];
    const unsafe = await api(app, admin.token).post(`/admin/donations/${id}/relist`).send({});
    expect(unsafe.status).toBe(422);
    expect((await donationOf(id)).status).toBe('review_required');
    rules = [fixtureRule];
    const ok = await api(app, admin.token)
      .post(`/admin/donations/${id}/relist`)
      .send({ note: 'Checked' });
    expect(ok.status).toBe(200);
    expect(ok.body.donation).toMatchObject({ status: 'listed', allocationRound: 2 });
    const [entry] = await entries('donation.relisted');
    expect(String(entry.actor)).toBe(String(admin.user._id));
    expect(entry.ip).not.toBe('system');
    expect(entry.before).toEqual({ status: 'review_required', allocationRound: 1 });
    expect(entry.after).toMatchObject({ allocationRound: 2, ruleVersions: [{ version: 1 }] });
    expect(
      (await api(app, admin.token).post(`/admin/donations/${id}/relist`).send({})).status,
    ).toBe(409);
  });

  it('refuses to relist once safeUntil has passed (expiry takes precedence)', async () => {
    const admin = await signIn(app, { role: 'admin' });
    const id = await listing({ status: 'review_required', reviewRequiredAt: T0 });
    clock = new Date('2026-12-22T12:00:00Z');
    expect(
      (await api(app, admin.token).post(`/admin/donations/${id}/relist`).send({})).status,
    ).toBe(409);
  });

  it('after a relist the safety-closed NGO is eligible again; a declined NGO stays excluded', async () => {
    const admin = await signIn(app, { role: 'admin' });
    const a = await ngo(1);
    const b = await ngo(2);
    const id = await listing();
    const first = await allocator.allocateOne(id);
    await api(app, a.token).post(`/offers/${first.offerId}/decline`).send({ reason: 'excess' });
    const second = await allocator.allocateOne(id);
    expect(String((await offerOf(second.offerId)).organization)).toBe(String(b.orgId));
    rules = [];
    expect((await api(app, b.token).post(`/offers/${second.offerId}/accept`).send({})).status).toBe(
      422,
    );
    rules = [fixtureRule];
    expect(
      (await api(app, admin.token).post(`/admin/donations/${id}/relist`).send({})).status,
    ).toBe(200);
    const third = await allocator.allocateOne(id);
    const offer = await offerOf(third.offerId);
    expect(String(offer.organization)).toBe(String(b.orgId));
    expect(offer).toMatchObject({ allocationRound: 2, attempt: 1 });
    // History is kept.
    expect(await Offer.countDocuments({ donation: id })).toBe(3);
  });

  it('relist racing expiry: exactly one wins', async () => {
    const admin = await signIn(app, { role: 'admin' });
    const id = await listing({
      status: 'review_required',
      reviewRequiredAt: T0,
      safeUntil: new Date(T0.getTime() + 60_000),
    });
    const [relist, expired] = await Promise.all([
      api(app, admin.token).post(`/admin/donations/${id}/relist`).send({}),
      expireOne(id, new Date(T0.getTime() + 60_000)),
    ]);
    const status = (await donationOf(id)).status;
    expect(status === 'expired' ? expired : relist.status === 200).toBe(true);
    expect(status === 'expired' ? relist.status : 0).not.toBe(200);
  });
});

describe('expiry and donor cancel (decisions 11, 15–16, 22, 24)', () => {
  const PAST = new Date('2026-12-22T12:00:00Z');

  it.each(['listed', 'review_required', 'unallocated'])('expires a %s donation', async (status) => {
    const id = await listing({ status });
    expect(await expireOne(id, PAST)).toBe(true);
    const [entry] = await entries('donation.expired');
    expectSystem(entry);
    expect(entry.before).toEqual({ status });
  });

  it('expiry closes an open offer as withdrawn (donation_expired)', async () => {
    await ngo(1);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    expect(await expireOne(id, PAST)).toBe(true);
    expect(await offerOf(offerId)).toMatchObject({
      status: 'withdrawn',
      closedReason: 'donation_expired',
    });
    expect((await entries('donation.expired'))[0].after.closedOfferId).toBe(offerId);
  });

  it('an accepted donation expires; its offer stays accepted as history (decision 24)', async () => {
    const a = await ngo(1);
    const id = await listing();
    const { offerId } = await allocator.allocateOne(id);
    await api(app, a.token).post(`/offers/${offerId}/accept`).send({});
    expect(await expireOne(id, PAST)).toBe(true);
    expect((await donationOf(id)).status).toBe('expired');
    expect((await offerOf(offerId)).status).toBe('accepted');
  });

  it('expiry takes precedence: a failed re-check after safeUntil changes nothing', async () => {
    const id = await listing();
    const session = await mongoose.startSession();
    let held;
    await session.withTransaction(async () => {
      held = await holdForReview({
        donationId: id,
        at: PAST,
        recheck: { failedCodes: ['X'], ruleVersions: [] },
        trigger: 'allocation',
        audit,
        session,
      });
    });
    await session.endSession();
    expect(held).toBe(false);
    expect((await donationOf(id)).status).toBe('listed');
  });

  it('accept racing expiry: exactly one wins', async () => {
    const a = await ngo(1);
    const safeUntil = new Date(T0.getTime() + 60 * 60_000);
    const id = await listing({
      safeUntil,
      pickupWindow: { start: T0, end: safeUntil },
    });
    const { offerId } = await allocator.allocateOne(id);
    const [res, expired] = await Promise.all([
      api(app, a.token).post(`/offers/${offerId}/accept`).send({}),
      expireOne(id, safeUntil),
    ]);
    const status = (await donationOf(id)).status;
    if (status === 'expired') {
      expect(expired).toBe(true);
      // Either the accept lost, or it won and the accepted donation then expired.
      expect([200, 409]).toContain(res.status);
    } else {
      expect(status).toBe('accepted');
      expect(res.status).toBe(200);
    }
    expect((await entries('donation.expired')).length).toBeLessThanOrEqual(1);
  });

  it.each(['review_required', 'unallocated'])('the donor cancels a %s donation', async (status) => {
    const donor = await signIn(app, { role: 'donor' });
    const id = await listing({ status, donor: donor.user._id });
    const result = await donations.cancel({
      id: String(id),
      auth: { userId: String(donor.user._id), role: 'donor' },
      ip: '203.0.113.5',
    });
    expect(result.status).toBe('cancelled');
    const [entry] = await entries('donation.cancelled');
    expect(entry.before).toEqual({ status });
    expect(entry.ip).toBe('203.0.113.5');
  });

  it('the donor cannot cancel an accepted donation (decisions 15, 22)', async () => {
    const donor = await signIn(app, { role: 'donor' });
    const id = await listing({ status: 'accepted', donor: donor.user._id });
    await Donation.collection.updateOne(
      { _id: id },
      { $set: { acceptedAt: T0, acceptedOrganization: new mongoose.Types.ObjectId() } },
    );
    await expect(
      donations.cancel({
        id: String(id),
        auth: { userId: String(donor.user._id), role: 'donor' },
        ip: '203.0.113.5',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await donationOf(id)).status).toBe('accepted');
  });

  it('cancel closes the open offer (withdrawn, donor_cancelled); a racing accept loses', async () => {
    const a = await ngo(1);
    const donor = await signIn(app, { role: 'donor' });
    const id = await listing({ donor: donor.user._id });
    const { offerId } = await allocator.allocateOne(id);
    const [cancelled, accept] = await Promise.allSettled([
      donations.cancel({
        id: String(id),
        auth: { userId: String(donor.user._id), role: 'donor' },
        ip: '203.0.113.5',
      }),
      api(app, a.token).post(`/offers/${offerId}/accept`).send({}),
    ]);
    const status = (await donationOf(id)).status;
    if (status === 'cancelled') {
      expect(cancelled.status).toBe('fulfilled');
      expect(await offerOf(offerId)).toMatchObject({
        status: 'withdrawn',
        closedReason: 'donor_cancelled',
      });
      expect(accept.value.status).toBe(409);
    } else {
      expect(status).toBe('accepted');
      expect(cancelled.status).toBe('rejected');
    }
  });
});

describe('NGO view privacy (ARCHITECTURE §9)', () => {
  it('hides the exact address and coordinates until this NGO has accepted', async () => {
    const { offerToNgoJSON } = await import('../../src/modules/offers/offer.domain.js');
    const donation = {
      _id: new mongoose.Types.ObjectId(),
      status: 'listed',
      items: [],
      address: ADDRESS,
      location: point(CENTER),
    };
    const base = { _id: new mongoose.Types.ObjectId(), distanceKm: 1, createdAt: new Date() };
    for (const status of ['open', 'declined', 'expired', 'withdrawn', 'closed_safety_review']) {
      const view = offerToNgoJSON({ ...base, status }, donation);
      expect(view.donation.address).toBeNull();
      expect(view.donation.location).toBeNull();
      expect(view.donation.city).toBe(ADDRESS.city);
      expect(view).not.toHaveProperty('score');
      expect(view).not.toHaveProperty('factors');
    }
    const accepted = offerToNgoJSON({ ...base, status: 'accepted' }, donation);
    expect(accepted.donation.address).toEqual(ADDRESS);
    expect(accepted.donation.location).not.toBeNull();
  });
});

describe('L4: safety-aware offer timeout (owner decision 2026-12-27)', () => {
  const pass = () => createAllocationPass({ allocator, offerTimeout });
  const offerFor = async (id) =>
    (await Offer.find({ donation: id }).sort({ createdAt: 1 }).lean())[0];
  const relist = async (id) => {
    const admin = await signIn(app, { role: 'admin' });
    return api(app, admin.token).post(`/admin/donations/${id}/relist`).send({});
  };

  it('valid rule + timeout: a genuine lapse (offer.expired), donation listed, NGO excluded', async () => {
    const a = await ngo(1);
    await ngo(2);
    const id = await listing();
    await pass()();
    const first = await offerFor(id);
    expect(String(first.organization)).toBe(String(a.orgId));
    clock = minutes(5);
    expect(await offerTimeout.expireOffer(first._id)).toBe('expired');
    expect((await offerOf(first._id)).status).toBe('expired');
    expect((await donationOf(id)).status).toBe('listed');
    expect(await entries('offer.expired')).toHaveLength(1);
    expect(await entries('donation.recheck_failed')).toHaveLength(0);
    const { offerId } = await allocator.allocateOne(id);
    expect(String((await offerOf(offerId)).organization)).not.toBe(String(a.orgId));
  });

  it('rule withdrawn + timeout: closed_safety_review and review_required, one system entry, no lapse', async () => {
    await ngo(1);
    const id = await listing();
    await pass()();
    const offer = await offerFor(id);
    rules = [];
    clock = minutes(5);
    expect(await offerTimeout.expireOffer(offer._id)).toBe('review_required');
    expect((await offerOf(offer._id)).status).toBe('closed_safety_review');
    expect((await donationOf(id)).status).toBe('review_required');
    const failures = await entries('donation.recheck_failed');
    expect(failures).toHaveLength(1);
    expectSystem(failures[0]);
    expect(failures[0].after).toMatchObject({
      trigger: 'offer_timeout',
      closedOfferId: String(offer._id),
      status: 'review_required',
    });
    expect(await entries('offer.expired')).toHaveLength(0);
    // Idempotent: a repeat finds no open offer and writes nothing.
    expect(await offerTimeout.expireOffer(offer._id)).toBeNull();
    expect(await pass()()).toMatchObject({ offersExpired: 0, reviewRequired: 0, offered: 0 });
    expect(await entries('donation.recheck_failed')).toHaveLength(1);
  });

  it('the manual pass reports the hold, not a lapse', async () => {
    await ngo(1);
    const id = await listing();
    await pass()();
    rules = [];
    clock = minutes(5);
    expect(await pass()()).toMatchObject({ offersExpired: 0, reviewRequired: 1, offered: 0 });
    expect((await donationOf(id)).status).toBe('review_required');
  });

  it('after a relist, the safety-closed NGO is eligible; declined and lapsed NGOs stay excluded', async () => {
    const declined = await ngo(1);
    const lapsed = await ngo(2);
    const safetyClosed = await ngo(3);
    const id = await listing();
    // Round 1: the nearest declines, the next lapses (rule valid), the third is safety-closed.
    await pass()();
    let offer = await offerFor(id);
    expect(String(offer.organization)).toBe(String(declined.orgId));
    await api(app, declined.token).post(`/offers/${offer._id}/decline`).send({ reason: 'timing' });
    await allocator.allocateOne(id);
    offer = await Offer.findOne({ donation: id, status: 'open' }).lean();
    expect(String(offer.organization)).toBe(String(lapsed.orgId));
    clock = minutes(5);
    expect(await offerTimeout.expireOffer(offer._id)).toBe('expired');
    await allocator.allocateOne(id);
    offer = await Offer.findOne({ donation: id, status: 'open' }).lean();
    expect(String(offer.organization)).toBe(String(safetyClosed.orgId));
    rules = [];
    clock = minutes(10);
    expect(await offerTimeout.expireOffer(offer._id)).toBe('review_required');

    // Explicit admin relist with a fresh passing re-check.
    rules = [fixtureRule];
    expect((await relist(id)).status).toBe(200);
    expect((await donationOf(id)).allocationRound).toBe(2);
    const { outcome, offerId } = await allocator.allocateOne(id);
    expect(outcome).toBe('offered');
    expect(String((await offerOf(offerId)).organization)).toBe(String(safetyClosed.orgId));
    const offered = await Offer.find({ donation: id, allocationRound: 2 }).lean();
    for (const o of offered) {
      expect([String(declined.orgId), String(lapsed.orgId)]).not.toContain(String(o.organization));
    }
  });

  it('expiry takes precedence: a timeout after safeUntil never holds or resurrects the donation', async () => {
    await ngo(1);
    const id = await listing();
    await pass()();
    const offer = await offerFor(id);
    rules = [];
    const late = new Date('2026-12-22T12:00:00Z'); // = safeUntil
    expect(await createExpireOne({ audit })(id, late)).toBe(true);
    expect(await offerTimeout.expireOffer(offer._id, late)).toBeNull(); // expiry closed it
    expect((await donationOf(id)).status).toBe('expired');
    expect(await entries('donation.recheck_failed')).toHaveLength(0);
  });

  it('a due offer whose donation passed safeUntil (not yet swept) is a genuine timeout only', async () => {
    await ngo(1);
    const id = await listing();
    await pass()();
    const offer = await offerFor(id);
    rules = [];
    const late = new Date('2026-12-22T12:00:00Z');
    expect(await offerTimeout.expireOffer(offer._id, late)).toBe('expired');
    expect((await donationOf(id)).status).toBe('listed'); // left for expiry, never review
    expect(await entries('donation.recheck_failed')).toHaveLength(0);
  });

  it('races: concurrent timeouts, and timeout vs accept, change state exactly once', async () => {
    const a = await ngo(1);
    const id = await listing();
    await pass()();
    const offer = await offerFor(id);
    rules = [];
    clock = minutes(5);
    const results = await Promise.all([
      offerTimeout.expireOffer(offer._id),
      offerTimeout.expireOffer(offer._id),
      offerTimeout.expireOffer(offer._id),
    ]);
    expect(results.filter((r) => r === 'review_required')).toHaveLength(1);
    expect(await entries('donation.recheck_failed')).toHaveLength(1);
    expect(await entries('offer.expired')).toHaveLength(0);

    // Second donation: accept (before expiresAt) races the timeout (at expiresAt).
    rules = [fixtureRule];
    clock = T0;
    const id2 = await listing();
    await allocator.allocateOne(id2);
    const open = await Offer.findOne({ donation: id2, status: 'open' }).lean();
    const [res, timedOut] = await Promise.all([
      api(app, a.token).post(`/offers/${open._id}/accept`).send({}),
      offerTimeout.expireOffer(open._id, open.expiresAt),
    ]);
    const final = await offerOf(open._id);
    if (res.status === 200) {
      expect(final.status).toBe('accepted');
      expect(timedOut).toBeNull();
    } else {
      expect(final.status).toBe('expired');
      expect(timedOut).toBe('expired');
    }
    // Exactly one outcome entry for this offer (offer.created is its other entry).
    expect(
      await AuditLog.countDocuments({
        entityId: open._id,
        action: mongoose.trusted({ $in: ['offer.accepted', 'offer.expired'] }),
      }),
    ).toBe(1);
    expect(await AuditLog.countDocuments({ entityId: open._id })).toBe(2);
  });

  it('an audit failure rolls back the whole hold', async () => {
    await ngo(1);
    const id = await listing();
    await pass()();
    const offer = await offerFor(id);
    rules = [];
    clock = minutes(5);
    auditFails = true;
    await expect(offerTimeout.expireOffer(offer._id)).rejects.toThrow('audit failure');
    auditFails = false;
    expect((await offerOf(offer._id)).status).toBe('open');
    expect((await donationOf(id)).status).toBe('listed');
    expect(await offerTimeout.expireOffer(offer._id)).toBe('review_required');
  });
});

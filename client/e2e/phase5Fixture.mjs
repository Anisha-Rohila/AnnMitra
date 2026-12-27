import bcrypt from 'bcrypt';
import { Donation } from '../../server/src/modules/donations/donation.model.js';
import { Organization } from '../../server/src/modules/organizations/organization.model.js';
import { Offer } from '../../server/src/modules/offers/offer.model.js';
import { User } from '../../server/src/modules/users/user.model.js';

/*
 * Phase 5 end-to-end test data (test stack only, in-memory database). It inserts users,
 * verified NGO organisations, listings and offers directly. It stores **no food-safety rule**
 * and activates none, and it creates no listing through the posting path (which stays
 * closed). Because no rule is active, the API's own re-check at accept and relist fails
 * closed, which is what the closed state should do; the passing paths are covered by the
 * server integration tests with fixture rules.
 */

export const PHASE5_PASSWORD = 'Phase5-E2e-Pass-1!';
const point = { type: 'Point', coordinates: [76.6654, 30.6845] };
const address = { line1: 'CEC', city: 'Mohali', state: 'Punjab', postalCode: '140307' };

const user = async (role, email) =>
  User.create({
    name: `E2E ${role}`,
    email,
    phone: '+919811100000',
    passwordHash: await bcrypt.hash(PHASE5_PASSWORD, 4),
    role,
    isEmailVerified: true,
  });

const ngoOrg = (owner, name) =>
  Organization.collection.insertOne({
    owner,
    name,
    type: 'ngo',
    registrationNo: `REG-${name}`,
    address,
    location: point,
    acceptsTiers: ['human'],
    dietaryAccepts: ['veg', 'non_veg'],
    verification: { status: 'verified', documents: [] },
    createdAt: new Date(),
    updatedAt: new Date(),
  });

const listing = async (donor, name, status, extra = {}) => {
  const now = Date.now();
  const { insertedId } = await Donation.collection.insertOne({
    donor,
    items: [
      {
        name,
        category: 'packaged_sealed',
        diet: 'veg',
        quantity: { value: 10, unit: 'packets' },
        allergens: { status: 'declared', items: [] },
        ingredientFlags: {},
        packaged: {
          useBy: new Date(now + 3 * 86_400_000).toISOString().slice(0, 10),
          labelStorage: 'room_temperature',
          batchNumber: 'E2E',
          unopened: true,
          storedAsLabelled: true,
        },
      },
    ],
    servings: 20,
    storage: 'room_temperature',
    safeUntil: new Date(now + 86_400_000),
    pickupWindow: { start: new Date(now), end: new Date(now + 3 * 3_600_000) },
    location: point,
    address,
    photos: [],
    declaration: { accepted: true, version: 'e2e-fixture' },
    status,
    allocationRound: 1,
    createdAt: new Date(now),
    updatedAt: new Date(now),
    ...extra,
  });
  return insertedId;
};

const offer = (donation, org, recipientUser, attempt) =>
  Offer.create({
    donation,
    organization: org,
    recipientUser,
    allocationRound: 1,
    attempt,
    score: 0.6,
    factors: { D: 0.9, C: 0.5, U: 0.7, R: 0.5, N: 0.5 },
    distanceKm: 1.2,
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });

/** Create the Phase 5 fixture once and return the emails the spec signs in with. */
export async function seedPhase5() {
  const stamp = Date.now();
  const donor = await user('donor', `p5-donor-${stamp}@e2e.annmitra.test`);
  const ngoA = await user('ngo', `p5-ngo-a-${stamp}@e2e.annmitra.test`);
  const ngoB = await user('ngo', `p5-ngo-b-${stamp}@e2e.annmitra.test`);
  const orgA = (await ngoOrg(ngoA._id, `Seva A ${stamp}`)).insertedId;
  const orgB = (await ngoOrg(ngoB._id, `Seva B ${stamp}`)).insertedId;

  const forA1 = await listing(donor._id, 'E2E Rice for A', 'listed');
  const forA2 = await listing(donor._id, 'E2E Bread for A', 'listed');
  const forB = await listing(donor._id, 'E2E Dal for B only', 'listed');
  await offer(forA1, orgA, ngoA._id, 1);
  await offer(forA2, orgA, ngoA._id, 1);
  const offerB = await offer(forB, orgB, ngoB._id, 1);
  await listing(donor._id, 'E2E Review item', 'review_required', { reviewRequiredAt: new Date() });
  await listing(donor._id, 'E2E Unallocated item', 'unallocated', { unallocatedAt: new Date() });

  return {
    password: PHASE5_PASSWORD,
    ngoA: ngoA.email,
    ngoB: ngoB.email,
    donor: donor.email,
    offerB: String(offerB._id),
  };
}

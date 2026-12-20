import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_ERROR_CODES, VALIDATION_CODES } from '@annmitra/shared';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { LOCATION, api, signIn } from '../helpers/phase3.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { User } from '../../src/modules/users/user.model.js';

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase3-profile');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

describe('GET /users/me', () => {
  it('returns the Phase 1 user object plus the Phase 3 fields, and nothing secret', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'donor' });
    const res = await api(app, token).get('/users/me');
    expect(res.status).toBe(200);
    expect(res.body.profile).toMatchObject({
      role: 'donor',
      location: null,
      organizationId: null,
      vehicleCapacityKg: null,
    });
    expect(res.body.profile).not.toHaveProperty('idVerification');
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|storageKey/);
  });

  it('includes an empty ID check for volunteers', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'volunteer' });
    const res = await api(app, token).get('/users/me');
    expect(res.body.profile.idVerification).toEqual({
      status: 'unsubmitted',
      submittedAt: null,
      reviewedAt: null,
      rejectionReason: null,
      documents: [],
    });
  });

  it('requires a signed-in user', async () => {
    const { app } = buildTestApp();
    const res = await api(app).get('/users/me');
    expect(res.status).toBe(401);
  });
});

describe('PATCH /users/me', () => {
  it('updates name, phone, language and location, and audits only field names', async () => {
    const { app } = buildTestApp();
    const { user, token } = await signIn(app);
    const res = await api(app, token)
      .patch('/users/me')
      .send({ name: ' New Name ', phone: '+91 98765-43211', language: 'hi', location: LOCATION });
    expect(res.status).toBe(200);
    expect(res.body.profile).toMatchObject({
      name: 'New Name',
      phone: '+919876543211',
      language: 'hi',
      location: LOCATION,
    });
    const stored = await User.findById(user._id);
    expect(stored.location.coordinates).toEqual([LOCATION.lng, LOCATION.lat]);
    const entry = await AuditLog.findOne({ action: 'user.profile_updated' }).lean();
    expect(entry.after).toEqual({ fields: ['language', 'location', 'name', 'phone'] });
    expect(JSON.stringify(entry)).not.toContain('New Name');
  });

  it('clears the location with null', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app);
    await api(app, token).patch('/users/me').send({ location: LOCATION });
    const res = await api(app, token).patch('/users/me').send({ location: null });
    expect(res.body.profile.location).toBeNull();
  });

  it('accepts vehicle capacity from volunteers only', async () => {
    const { app } = buildTestApp();
    const volunteer = await signIn(app, { role: 'volunteer' });
    const ok = await api(app, volunteer.token).patch('/users/me').send({ vehicleCapacityKg: 40 });
    expect(ok.body.profile.vehicleCapacityKg).toBe(40);

    const donor = await signIn(app, { role: 'donor' });
    const refused = await api(app, donor.token).patch('/users/me').send({ vehicleCapacityKg: 40 });
    expect(refused.status).toBe(400);
    expect(refused.body.error.details).toEqual([
      { path: 'vehicleCapacityKg', code: VALIDATION_CODES.FIELD_NOT_ALLOWED },
    ]);
  });

  it.each([
    ['an empty body', {}, '', VALIDATION_CODES.EMPTY_UPDATE],
    ['a bad phone', { phone: '12345' }, 'phone', VALIDATION_CODES.PHONE_INVALID],
    ['an unknown language', { language: 'fr' }, 'language', VALIDATION_CODES.LANGUAGE_INVALID],
    [
      'a point outside India',
      { location: { lat: 51.5, lng: -0.1 } },
      'location.lat',
      VALIDATION_CODES.LOCATION_INVALID,
    ],
    [
      'swapped coordinates',
      { location: { lat: 76.6, lng: 30.7 } },
      'location.lat',
      VALIDATION_CODES.LOCATION_INVALID,
    ],
  ])('refuses %s', async (label, body, path, code) => {
    const { app } = buildTestApp();
    const { token } = await signIn(app);
    const res = await api(app, token).patch('/users/me').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.VALIDATION_ERROR);
    expect(res.body.error.details).toContainEqual({ path, code });
  });

  it('ignores attempts to change role, email, verification or standing', async () => {
    const { app } = buildTestApp();
    const { user, token } = await signIn(app, { role: 'donor', isEmailVerified: false });
    const res = await api(app, token)
      .patch('/users/me')
      .send({
        name: 'Still Donor',
        role: 'admin',
        email: 'other@example.org',
        isEmailVerified: true,
        standing: 'active',
        idVerification: { status: 'verified' },
      });
    expect(res.status).toBe(200);
    const stored = await User.findById(user._id).lean();
    expect(stored.role).toBe('donor');
    expect(stored.email).toBe(user.email);
    expect(stored.isEmailVerified).toBe(false);
    expect(stored.idVerification).toBeUndefined();
  });
});

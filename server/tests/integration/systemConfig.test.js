import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API_ERROR_CODES, SYSTEM_CONFIG_KEYS, VALIDATION_CODES } from '@annmitra/shared';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { api, signIn } from '../helpers/phase3.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase3-config');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

describe('settings', () => {
  it('lists every setting with defaults and metadata', async () => {
    const { app } = buildTestApp();
    const admin = await signIn(app, { role: 'admin' });
    const res = await api(app, admin.token).get('/admin/config');
    expect(res.body.settings.map((s) => s.key)).toEqual(SYSTEM_CONFIG_KEYS);
    const radius = res.body.settings.find((s) => s.key === 'allocation.initialRadiusKm');
    expect(radius).toMatchObject({
      value: 10,
      isDefault: true,
      provisional: false,
      usedFromPhase: 5,
    });
    expect(res.body.settings.find((s) => s.key === 'feasibility.avgSpeedKmh').provisional).toBe(
      true,
    );
  });

  it('updates a setting with validation and audits old and new values', async () => {
    const { app } = buildTestApp();
    const admin = await signIn(app, { role: 'admin' });
    const client = api(app, admin.token);
    const res = await client
      .put('/admin/config/allocation.weights')
      .send({ value: { D: 0.4, C: 0.2, U: 0.2, R: 0.1, N: 0.1 } });
    expect(res.status).toBe(200);
    expect(res.body.setting).toMatchObject({ isDefault: false, value: { D: 0.4 } });
    const entry = await AuditLog.findOne({ action: 'system_config.updated' }).lean();
    expect(entry.before.value.D).toBe(0.3);
    expect(entry.after.value.D).toBe(0.4);
  });

  it.each([
    ['weights that do not sum to 1', 'allocation.weights', { D: 0.5, C: 0.5, U: 0.5, R: 0, N: 0 }],
    ['an extra weight', 'allocation.weights', { D: 0.3, C: 0.25, U: 0.2, R: 0.15, N: 0.1, X: 0 }],
    ['a radius of 0', 'allocation.initialRadiusKm', 0],
    ['a fractional timeout', 'offers.timeoutMinutes', 2.5],
    ['locales without English', 'i18n.publishedLocales', ['hi']],
    ['an unknown locale', 'i18n.publishedLocales', ['en', 'fr']],
    ['a pilot centre outside India', 'pilot.center', { lat: 0, lng: 0 }],
    ['a string for a number', 'reliability.pauseDays', '3'],
  ])('refuses %s', async (label, key, value) => {
    const { app } = buildTestApp();
    const admin = await signIn(app, { role: 'admin' });
    const res = await api(app, admin.token).put(`/admin/config/${key}`).send({ value });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: 'value', code: VALIDATION_CODES.CONFIG_VALUE_INVALID },
    ]);
    expect(await AuditLog.countDocuments({ action: 'system_config.updated' })).toBe(0);
  });

  it('refuses derived and unknown keys', async () => {
    const { app } = buildTestApp();
    const admin = await signIn(app, { role: 'admin' });
    const client = api(app, admin.token);
    const derived = await client.put('/admin/config/animalTier.enabled').send({ value: true });
    expect(derived.status).toBe(409);
    expect(derived.body.error.code).toBe(API_ERROR_CODES.CONFIG_READ_ONLY);
    expect((await client.put('/admin/config/__proto__').send({ value: 1 })).status).toBe(404);
    expect((await client.put('/admin/config/constructor').send({ value: 1 })).status).toBe(404);
    expect((await client.put('/admin/config/pilot.name').send({})).status).toBe(400);
  });

  it('the public endpoint needs no sign-in and reflects published locales and the pilot', async () => {
    const { app } = buildTestApp();
    const before = await api(app).get('/config/public');
    expect(before.body).toEqual({
      i18n: { publishedLocales: ['en'] },
      pilot: { name: 'CEC Landran', center: null, serviceRadiusKm: null },
    });
    const admin = await signIn(app, { role: 'admin' });
    await api(app, admin.token)
      .put('/admin/config/pilot.center')
      .send({ value: { lat: 30.69, lng: 76.66 } });
    await api(app, admin.token)
      .put('/admin/config/i18n.publishedLocales')
      .send({ value: ['pa', 'en'] });
    const after = await api(app).get('/config/public');
    expect(after.body.pilot.center).toEqual({ lat: 30.69, lng: 76.66 });
    expect(after.body.i18n.publishedLocales).toEqual(['en', 'pa']);
  });

  it('exposes Retry-After to allowed origins through CORS', async () => {
    const { app } = buildTestApp();
    const res = await api(app).get('/config/public').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-expose-headers']).toContain('Retry-After');
    const other = await api(app).get('/config/public').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-expose-headers']).toBeUndefined();
  });
});

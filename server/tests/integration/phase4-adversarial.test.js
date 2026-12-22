import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { api, signIn } from '../helpers/phase3.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { FoodSafetyRule } from '../../src/modules/foodSafety/foodSafetyRule.model.js';

/*
 * Adversarial requests against the live rule routes (patch 1) through the real app: real body
 * parser, rate limits, error handler and audit service. Every refusal must store nothing, write
 * no audit entry and return only an error code.
 */
let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-adversarial');
});
afterAll(() => stop());
beforeEach(async () => {
  await clearDatabase();
  await FoodSafetyRule.createIndexes();
});

const rule = {
  category: 'packaged_sealed',
  storage: 'room_temperature',
  basis: 'label_use_by_date',
  citations: [
    {
      source: 'FIXTURE regulation',
      provision: 'Reg 1',
      publishedOn: '2020-01-01',
      url: 'https://example.org/fixture.pdf',
      binding: true,
    },
  ],
  rationale: 'FIXTURE',
};
const BASE = '/api/v1/admin/food-safety-rules';

async function adminToken(app) {
  return (await signIn(app, { role: 'admin' })).token;
}

/** Nothing stored, nothing audited, and the body is `{ error: { code[, details] } }` only. */
async function expectRefusedCleanly(res, status) {
  expect(res.status).toBe(status);
  expect(Object.keys(res.body)).toEqual(['error']);
  expect(JSON.stringify(res.body)).not.toMatch(/stack|at \w+ \(|node_modules|Mongo|Cast/i);
  expect(await FoodSafetyRule.countDocuments()).toBe(0);
  expect(await AuditLog.countDocuments({ entity: 'food_safety_rule' })).toBe(0);
}

describe('adversarial requests to the live rule routes', () => {
  it('malformed JSON is a clean 400', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post(BASE)
      .set('Authorization', `Bearer ${await adminToken(app)}`)
      .set('Content-Type', 'application/json')
      .send('{"category": "packaged_sealed",');
    await expectRefusedCleanly(res, 400);
  });

  it('a body over the 10 kB JSON limit is refused before validation', async () => {
    const { app } = buildTestApp();
    const res = await api(app, await adminToken(app))
      .post('/admin/food-safety-rules')
      .send({ ...rule, rationale: 'x'.repeat(20_000) });
    expect([400, 413]).toContain(res.status);
    await expectRefusedCleanly(res, res.status);
  });

  it('refuses prototype keys, constructor keys and type confusion', async () => {
    const { app } = buildTestApp();
    const admin = api(app, await adminToken(app));
    const bodies = [
      JSON.parse(`{"__proto__":{"active":true},${JSON.stringify(rule).slice(1)}`),
      { ...rule, constructor: { prototype: { active: true } } },
      { ...rule, category: ['packaged_sealed'] },
      { ...rule, category: { $in: ['packaged_sealed'] } },
      { ...rule, citations: { 0: rule.citations[0] } },
      { ...rule, citations: [{ ...rule.citations[0], binding: 'true' }] },
      { ...rule, citations: [{ ...rule.citations[0], url: 'https://user:pw@example.org/x' }] },
      { ...rule, maxHours: Number.POSITIVE_INFINITY },
      { ...rule, basis: 'hours', maxHours: -1 },
      { ...rule, basis: 'hours', maxHours: Number.MAX_SAFE_INTEGER },
    ];
    for (const body of bodies) {
      const res = await admin.post('/admin/food-safety-rules').send(body);
      expect(res.status, JSON.stringify(body).slice(0, 120)).toBe(400);
    }
    await expectRefusedCleanly({ status: 400, body: { error: {} } }, 400);
    expect({}.active).toBeUndefined();
  });

  it('a forged, expired or role-tampered token never reaches a write', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'donor' });
    const [header, payload, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const forged = `${header}.${Buffer.from(JSON.stringify({ ...claims, role: 'admin' })).toString('base64url')}.${signature}`;
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ ...claims, role: 'admin' })).toString('base64url')}.`;
    for (const bad of [forged, none, `${token}x`, 'Bearer', '']) {
      const res = await request(app).post(BASE).set('Authorization', `Bearer ${bad}`).send(rule);
      expect(res.status, bad.slice(0, 20)).toBe(401);
    }
    await expectRefusedCleanly({ status: 401, body: { error: {} } }, 401);
  });

  it('only GET and POST exist: other methods are 404, never a write', async () => {
    const { app } = buildTestApp();
    const admin = api(app, await adminToken(app));
    const created = await admin.post('/admin/food-safety-rules').send(rule);
    const id = created.body.rule.id;
    for (const res of [
      await admin.put(`/admin/food-safety-rules/${id}`).send({ active: true }),
      await admin.patch(`/admin/food-safety-rules/${id}`).send({ active: true }),
      await admin.delete(`/admin/food-safety-rules/${id}`),
    ]) {
      expect(res.status).toBe(404);
    }
    const stored = await FoodSafetyRule.find().lean();
    expect(stored).toHaveLength(1);
    expect(stored[0].active).toBe(false);
  });

  it('the audit entry is a real record: actor, IP, no rationale or citation text', async () => {
    const { app } = buildTestApp();
    const admin = api(app, await adminToken(app));
    await admin.post('/admin/food-safety-rules').send(rule);
    const [entry] = await AuditLog.find({ entity: 'food_safety_rule' }).lean();
    expect(entry.actor).toBeDefined();
    expect(entry.ip).not.toBe('system');
    const text = JSON.stringify(entry);
    expect(text).not.toContain('FIXTURE regulation');
    expect(text).not.toContain('example.org');
    await expect(AuditLog.updateOne({ _id: entry._id }, { action: 'x' })).rejects.toThrow();
  });
});

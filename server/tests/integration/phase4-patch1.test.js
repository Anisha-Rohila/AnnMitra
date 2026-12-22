import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { api, signIn } from '../helpers/phase3.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { FoodSafetyRule } from '../../src/modules/foodSafety/foodSafetyRule.model.js';

// Verifies integration patch 1 (PHASE-4-PLAN §15): real mount and real recordAudit.
let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-patch1');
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

describe('patch 1: rule routes mounted in app.js', () => {
  it('fails closed with no rules, and admins manage rules through the real audit log', async () => {
    const { app } = buildTestApp();
    const donor = api(app, (await signIn(app)).token);
    expect((await donor.get('/food-safety-rules')).body.rules).toEqual([]);
    expect((await donor.post('/admin/food-safety-rules').send(rule)).status).toBe(403);

    const admin = api(app, (await signIn(app, { role: 'admin' })).token);
    const created = await admin.post('/admin/food-safety-rules').send(rule);
    expect(created.status).toBe(201);
    expect(created.body.rule.active).toBe(false);
    const id = created.body.rule.id;
    expect((await admin.post(`/admin/food-safety-rules/${id}/activate`).send({})).status).toBe(400);
    expect((await donor.get('/food-safety-rules')).body.rules).toEqual([]);

    const activated = await admin
      .post(`/admin/food-safety-rules/${id}/activate`)
      .send({ approvalReference: 'TEST ONLY' });
    expect(activated.status).toBe(200);
    expect((await donor.get('/food-safety-rules')).body.rules).toHaveLength(1);

    const actions = (await AuditLog.find({ entity: 'food_safety_rule' }).lean()).map(
      (e) => e.action,
    );
    expect(actions).toEqual(['food_safety_rule.created', 'food_safety_rule.activated']);
  });

  it('keeps the Phase 3 admin router working next to the new mount', async () => {
    const { app } = buildTestApp();
    const admin = api(app, (await signIn(app, { role: 'admin' })).token);
    expect((await admin.get('/admin/config')).status).toBe(200);
    expect((await api(app, (await signIn(app)).token).get('/admin/config')).status).toBe(403);
  });
});

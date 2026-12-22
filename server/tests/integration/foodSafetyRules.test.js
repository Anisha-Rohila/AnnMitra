import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { api, signIn } from '../helpers/phase3.js';
import { FoodSafetyRule } from '../../src/modules/foodSafety/foodSafetyRule.model.js';
import {
  FOOD_SAFETY_AUDIT,
  createFoodSafetyRuleService,
} from '../../src/modules/foodSafety/foodSafety.service.js';
import { createFoodSafetyRouters } from '../../src/modules/foodSafety/foodSafety.routes.js';
import { authorize } from '../../src/middlewares/authorize.js';

/*
 * FIXTURE RULES ONLY. Nothing here is an approved rule, and the in-memory database is cleared
 * before every test. The routes are mounted under the test-only /fixture prefix through the
 * mountApiV1 hook, so they never collide with the real mount (patch 1, PHASE-4-PLAN §15), which
 * `phase4-patch1.test.js` covers. Audit entries here go to a test-only array so each test can
 * check that every entry is written inside the transaction.
 */

const auditLog = [];
/** Test audit writer: records inside the transaction, like `recordAudit`. */
let auditFails = false;
async function testAudit(entry, { session }) {
  if (!session) throw new Error('audit must run inside the transaction');
  if (auditFails) throw new Error('audit store down');
  auditLog.push({ ...entry, inTransaction: session.inTransaction() });
}

const binding = {
  source: 'FIXTURE binding source',
  provision: 'FIXTURE provision',
  publishedOn: '2020-01-01',
  url: 'https://example.invalid/fixture-binding.pdf',
  binding: true,
};
const guidance = { ...binding, source: 'FIXTURE guidance', binding: false };

const ruleBody = (overrides = {}) => ({
  category: 'packaged_sealed',
  storage: 'room_temperature',
  basis: 'label_use_by_date',
  citations: [binding],
  rationale: 'FIXTURE rationale for tests only',
  ...overrides,
});

let rules;
function app() {
  rules = createFoodSafetyRuleService({ audit: testAudit });
  return buildTestApp({
    mountApiV1: (router, { authenticate }) => {
      const { donorRouter, adminRouter } = createFoodSafetyRouters({ authenticate, rules });
      router.use('/fixture/food-safety-rules', donorRouter);
      router.use('/fixture/admin/food-safety-rules', adminRouter);
      // Proves the hook is wired the same way as other admin routes.
      router.get('/fixtures/food-safety/admin', authenticate, authorize('admin'), (req, res) =>
        res.json({ ok: true }),
      );
    },
  }).app;
}

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase4-food-safety-rules');
  await FoodSafetyRule.init();
});
afterAll(() => stop());
beforeEach(async () => {
  auditLog.length = 0;
  await clearDatabase();
  await FoodSafetyRule.createIndexes();
});

async function adminClient(a) {
  const { user, token } = await signIn(a, { role: 'admin' });
  return { user, client: api(a, token) };
}

async function createRule(client, overrides) {
  const res = await client.post('/fixture/admin/food-safety-rules').send(ruleBody(overrides));
  expect(res.status).toBe(201);
  return res.body.rule;
}

describe('access control', () => {
  it('401 without a token', async () => {
    const a = app();
    expect((await api(a).get('/fixture/admin/food-safety-rules')).status).toBe(401);
    expect((await api(a).get('/fixture/food-safety-rules')).status).toBe(401);
  });

  it.each(['donor', 'ngo', 'volunteer', 'partner'])(
    'a %s gets 403 on every admin route',
    async (role) => {
      const a = app();
      const fields = role === 'partner' ? { role, partnerType: 'compost' } : { role };
      const { token } = await signIn(a, fields);
      const c = api(a, token);
      const id = new mongoose.Types.ObjectId().toString();
      const responses = await Promise.all([
        c.get('/fixture/admin/food-safety-rules'),
        c.post('/fixture/admin/food-safety-rules').send(ruleBody()),
        c.post(`/fixture/admin/food-safety-rules/${id}/versions`).send(ruleBody()),
        c.post(`/fixture/admin/food-safety-rules/${id}/activate`).send({ approvalReference: 'x' }),
        c.post(`/fixture/admin/food-safety-rules/${id}/deactivate`),
      ]);
      for (const res of responses) expect(res.status).toBe(403);
      expect(await FoodSafetyRule.countDocuments()).toBe(0);
    },
  );

  it.each(['admin', 'ngo', 'volunteer'])('a %s gets 403 on the donor rule list', async (role) => {
    const a = app();
    const { token } = await signIn(a, { role });
    expect((await api(a, token).get('/fixture/food-safety-rules')).status).toBe(403);
  });
});

describe('creating rules', () => {
  it('creates version 1, always inactive, and audits it inside the transaction', async () => {
    const a = app();
    const { client, user } = await adminClient(a);
    const rule = await createRule(client);
    expect(rule).toMatchObject({ version: 1, active: false, category: 'packaged_sealed' });
    expect(rule.approvalReference).toBeNull();
    expect(auditLog).toHaveLength(1);
    expect(auditLog[0]).toMatchObject({
      action: FOOD_SAFETY_AUDIT.CREATED,
      actor: user._id.toString(),
      inTransaction: true,
    });
    expect(auditLog[0].after).not.toHaveProperty('rationale');
    expect(JSON.stringify(auditLog[0])).not.toContain('FIXTURE rationale');
  });

  it.each([
    ['active: true', { active: true }],
    ['version', { version: 9 }],
    ['approvalReference', { approvalReference: 'ADR' }],
    ['activatedBy', { activatedBy: new mongoose.Types.ObjectId().toString() }],
  ])('refuses a client-sent %s and stores nothing', async (_label, extra) => {
    const a = app();
    const { client } = await adminClient(a);
    const res = await client.post('/fixture/admin/food-safety-rules').send(ruleBody(extra));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await FoodSafetyRule.countDocuments()).toBe(0);
  });

  it.each([
    ['no citations', { citations: [] }],
    ['http citation url', { citations: [{ ...binding, url: 'http://example.invalid/a.pdf' }] }],
    ['javascript url', { citations: [{ ...binding, url: 'javascript:alert(1)' }] }],
    ['six citations', { citations: Array(6).fill(binding) }],
    ['P1 category', { category: 'cooked_gravy_dish' }],
    ['unknown storage', { storage: 'counter' }],
    ['maxHours on a label rule', { maxHours: 2 }],
    ['hours rule without maxHours', { basis: 'max_hours_since_preparation' }],
    ['operator object', { category: { $ne: 'x' } }],
  ])('refuses %s', async (_label, overrides) => {
    const a = app();
    const { client } = await adminClient(a);
    const res = await client.post('/fixture/admin/food-safety-rules').send(ruleBody(overrides));
    expect(res.status).toBe(400);
    expect(await FoodSafetyRule.countDocuments()).toBe(0);
    expect(auditLog).toHaveLength(0);
  });

  it('accepts a guidance-only rule but keeps it inactive (activation is refused later)', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client, { citations: [guidance] });
    expect(rule.active).toBe(false);
  });

  it('409 when the pair already exists (changes are new versions)', async () => {
    const a = app();
    const { client } = await adminClient(a);
    await createRule(client);
    const res = await client.post('/fixture/admin/food-safety-rules').send(ruleBody());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('RULE_STATE_CONFLICT');
  });

  it('two concurrent creates of one pair leave exactly one rule', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const [r1, r2] = await Promise.all([
      client.post('/fixture/admin/food-safety-rules').send(ruleBody()),
      client.post('/fixture/admin/food-safety-rules').send(ruleBody()),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect(await FoodSafetyRule.countDocuments()).toBe(1);
  });
});

describe('versions', () => {
  it('creates an inactive next version that supersedes the latest, leaving the active one', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const v1 = await createRule(client);
    await client
      .post(`/fixture/admin/food-safety-rules/${v1.id}/activate`)
      .send({ approvalReference: 'FIXTURE-1' });
    const res = await client
      .post(`/fixture/admin/food-safety-rules/${v1.id}/versions`)
      .send({ basis: 'label_use_by_date', citations: [binding], rationale: 'FIXTURE v2' });
    expect(res.status).toBe(201);
    expect(res.body.rule).toMatchObject({ version: 2, active: false, supersedes: v1.id });
    const active = await FoodSafetyRule.find({ active: true });
    expect(active.map((r) => r.version)).toEqual([1]);
  });

  it('refuses category or storage in a version body', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const v1 = await createRule(client);
    const res = await client
      .post(`/fixture/admin/food-safety-rules/${v1.id}/versions`)
      .send({ ...ruleBody(), category: 'cooked_meal' });
    expect(res.status).toBe(400);
  });

  it('two concurrent versions of one pair: one 201, one 409, no shared number', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const v1 = await createRule(client);
    const body = { basis: 'label_use_by_date', citations: [binding], rationale: 'FIXTURE' };
    const results = await Promise.all([
      client.post(`/fixture/admin/food-safety-rules/${v1.id}/versions`).send(body),
      client.post(`/fixture/admin/food-safety-rules/${v1.id}/versions`).send(body),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(201);
    expect([201, 409]).toContain(statuses[1]);
    const versions = (await FoodSafetyRule.find()).map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('404 for an unknown or malformed id', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const body = { basis: 'label_use_by_date', citations: [binding], rationale: 'FIXTURE' };
    const unknown = new mongoose.Types.ObjectId().toString();
    expect(
      (await client.post(`/fixture/admin/food-safety-rules/${unknown}/versions`).send(body)).status,
    ).toBe(404);
    expect(
      (await client.post('/fixture/admin/food-safety-rules/not-an-id/versions').send(body)).status,
    ).toBe(404);
    // A 12-character string is a "valid" ObjectId to Mongoose; it must still be a 404.
    for (const id of ['aaaaaaaaaaaa', 'abcdefghijkl']) {
      for (const action of ['versions', 'activate', 'deactivate']) {
        const res = await client
          .post(`/fixture/admin/food-safety-rules/${id}/${action}`)
          .send(action === 'versions' ? body : { approvalReference: 'x' });
        expect(res.status, ` ${action}`).toBe(404);
      }
    }
    expect(await FoodSafetyRule.countDocuments()).toBe(0);
  });
});

describe('activation (ADR-0015 D16)', () => {
  it('requires an approval reference', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    for (const body of [{}, { approvalReference: '' }, { approvalReference: '   ' }]) {
      const res = await client
        .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
        .send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('APPROVAL_REFERENCE_REQUIRED');
    }
    expect((await FoodSafetyRule.findById(rule.id)).active).toBe(false);
  });

  it('refuses a rule without a binding citation', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client, { citations: [guidance] });
    const res = await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'FIXTURE' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CITATION_BINDING_REQUIRED');
    expect((await FoodSafetyRule.findById(rule.id)).active).toBe(false);
    expect(auditLog.map((e) => e.action)).toEqual([FOOD_SAFETY_AUDIT.CREATED]);
  });

  it('activates, records who, when and the reference, and audits it', async () => {
    const a = app();
    const { client, user } = await adminClient(a);
    const rule = await createRule(client);
    const res = await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'FIXTURE approval ref' });
    expect(res.status).toBe(200);
    expect(res.body.rule).toMatchObject({
      active: true,
      approvalReference: 'FIXTURE approval ref',
    });
    expect(res.body.rule.activatedBy).toBe(user._id.toString());
    const entry = auditLog.at(-1);
    expect(entry).toMatchObject({ action: FOOD_SAFETY_AUDIT.ACTIVATED, inTransaction: true });
    expect(entry.after.approvalReference).toBe('FIXTURE approval ref');
  });

  it('409 when the rule is already active', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'A' });
    const res = await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'A' });
    expect(res.status).toBe(409);
  });

  it('activating v2 deactivates v1 in the same transaction', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const v1 = await createRule(client);
    await client
      .post(`/fixture/admin/food-safety-rules/${v1.id}/activate`)
      .send({ approvalReference: 'A' });
    const v2 = (
      await client
        .post(`/fixture/admin/food-safety-rules/${v1.id}/versions`)
        .send({ basis: 'label_use_by_date', citations: [binding], rationale: 'FIXTURE v2' })
    ).body.rule;
    const res = await client
      .post(`/fixture/admin/food-safety-rules/${v2.id}/activate`)
      .send({ approvalReference: 'B' });
    expect(res.status).toBe(200);
    const active = await FoodSafetyRule.find({ active: true });
    expect(active.map((r) => r.version)).toEqual([2]);
    expect((await FoodSafetyRule.findById(v1.id)).deactivatedAt).toBeInstanceOf(Date);
    expect(auditLog.slice(-2).map((e) => e.action)).toEqual([
      FOOD_SAFETY_AUDIT.DEACTIVATED,
      FOOD_SAFETY_AUDIT.ACTIVATED,
    ]);
  });

  it('two versions activated concurrently: exactly one active rule for the pair', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const v1 = await createRule(client);
    const body = { basis: 'label_use_by_date', citations: [binding], rationale: 'FIXTURE v2' };
    const v2 = (await client.post(`/fixture/admin/food-safety-rules/${v1.id}/versions`).send(body))
      .body.rule;
    const results = await Promise.all([
      client
        .post(`/fixture/admin/food-safety-rules/${v1.id}/activate`)
        .send({ approvalReference: 'A' }),
      client
        .post(`/fixture/admin/food-safety-rules/${v2.id}/activate`)
        .send({ approvalReference: 'B' }),
    ]);
    expect(results.map((r) => r.status)).toContain(200);
    for (const r of results) expect([200, 409]).toContain(r.status);
    expect(await FoodSafetyRule.countDocuments({ active: true })).toBe(1);
  });

  it('the database refuses a second active rule for a pair even when written directly', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const v1 = await createRule(client);
    await client
      .post(`/fixture/admin/food-safety-rules/${v1.id}/activate`)
      .send({ approvalReference: 'A' });
    await expect(
      FoodSafetyRule.create({
        ...ruleBody(),
        version: 2,
        active: true,
        approvalReference: 'direct',
        activatedBy: new mongoose.Types.ObjectId(),
        activatedAt: new Date(),
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});

describe('deactivation', () => {
  it('deactivates an active rule and audits it', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'A' });
    const res = await client.post(`/fixture/admin/food-safety-rules/${rule.id}/deactivate`);
    expect(res.status).toBe(200);
    expect(res.body.rule.active).toBe(false);
    expect(auditLog.at(-1).action).toBe(FOOD_SAFETY_AUDIT.DEACTIVATED);
  });

  it('409 for an inactive rule; concurrent deactivations: one 200, one 409', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    expect(
      (await client.post(`/fixture/admin/food-safety-rules/${rule.id}/deactivate`)).status,
    ).toBe(409);
    await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'A' });
    const results = await Promise.all([
      client.post(`/fixture/admin/food-safety-rules/${rule.id}/deactivate`),
      client.post(`/fixture/admin/food-safety-rules/${rule.id}/deactivate`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(auditLog.filter((e) => e.action === FOOD_SAFETY_AUDIT.DEACTIVATED)).toHaveLength(1);
  });
});

describe('listing', () => {
  it('donors see only active rules, summarised without admin fields', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    await createRule(client, { storage: 'refrigerated' });
    const { token } = await signIn(a, { role: 'donor' });
    const donor = api(a, token);
    expect((await donor.get('/fixture/food-safety-rules')).body.rules).toEqual([]);
    await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'SECRET-REF' });
    const res = await donor.get('/fixture/food-safety-rules');
    expect(res.body.rules).toHaveLength(1);
    expect(res.body.rules[0]).toEqual({
      category: 'packaged_sealed',
      storage: 'room_temperature',
      basis: 'label_use_by_date',
      maxHours: null,
      citations: [{ source: binding.source, provision: binding.provision }],
    });
    expect(JSON.stringify(res.body)).not.toContain('SECRET-REF');
  });

  it('admins list every version and can filter by active', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    await createRule(client, { storage: 'frozen' });
    await client
      .post(`/fixture/admin/food-safety-rules/${rule.id}/activate`)
      .send({ approvalReference: 'A' });
    expect((await client.get('/fixture/admin/food-safety-rules')).body.rules).toHaveLength(2);
    expect(
      (await client.get('/fixture/admin/food-safety-rules?active=true')).body.rules,
    ).toHaveLength(1);
    expect(
      (await client.get('/fixture/admin/food-safety-rules?active=false')).body.rules,
    ).toHaveLength(1);
    expect((await client.get('/fixture/admin/food-safety-rules?active=yes')).status).toBe(400);
    expect((await client.get('/fixture/admin/food-safety-rules?active[$ne]=x')).status).toBe(400);
    expect((await client.get('/fixture/admin/food-safety-rules?other=1')).status).toBe(400);
  });
});

describe('model guards (defence in depth)', () => {
  it('defaults to inactive and refuses an active rule without its activation record', async () => {
    const created = await FoodSafetyRule.create({ ...ruleBody(), version: 1 });
    expect(created.active).toBe(false);
    await expect(
      FoodSafetyRule.create({ ...ruleBody(), storage: 'frozen', version: 1, active: true }),
    ).rejects.toThrow();
  });

  it('refuses an active rule without a binding citation', async () => {
    await expect(
      FoodSafetyRule.create({
        ...ruleBody({ citations: [guidance] }),
        version: 1,
        active: true,
        approvalReference: 'x',
        activatedBy: new mongoose.Types.ObjectId(),
        activatedAt: new Date(),
      }),
    ).rejects.toThrow();
  });

  it('declares the unique version index and the partial unique active index', async () => {
    const indexes = await FoodSafetyRule.collection.indexes();
    const byKey = (k) => indexes.find((i) => JSON.stringify(i.key) === JSON.stringify(k));
    expect(byKey({ category: 1, storage: 1, version: 1 })).toMatchObject({ unique: true });
    expect(byKey({ category: 1, storage: 1 })).toMatchObject({
      unique: true,
      partialFilterExpression: { active: true },
    });
  });

  it('the service refuses to start without an audit writer', () => {
    expect(() => createFoodSafetyRuleService({})).toThrow(TypeError);
  });
});

describe('fail closed by default', () => {
  it('a fresh database has no rules, so the donor list is empty', async () => {
    const a = app();
    const { token } = await signIn(a, { role: 'donor' });
    const res = await api(a, token).get('/fixture/food-safety-rules');
    expect(res.status).toBe(200);
    expect(res.body.rules).toEqual([]);
    expect(await rules.activeRules()).toEqual([]);
  });
});

describe('Phase 4 security review: rule writes', () => {
  const activate = (client, id) =>
    client
      .post(`/fixture/admin/food-safety-rules/${id}/activate`)
      .send({ approvalReference: 'REF-1' });

  it('refuses state fields and operator objects on every write, changing nothing', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    const versionBody = { basis: 'label_use_by_date', citations: [binding], rationale: 'v2' };
    const attempts = [
      ['post', '/fixture/admin/food-safety-rules', ruleBody({ active: true })],
      ['post', '/fixture/admin/food-safety-rules', ruleBody({ createdBy: '0'.repeat(24) })],
      ['post', '/fixture/admin/food-safety-rules', ruleBody({ category: { $ne: null } })],
      [
        'post',
        `/fixture/admin/food-safety-rules/${rule.id}/versions`,
        { ...versionBody, version: 9 },
      ],
      [
        'post',
        `/fixture/admin/food-safety-rules/${rule.id}/versions`,
        { ...versionBody, active: true },
      ],
      [
        'post',
        `/fixture/admin/food-safety-rules/${rule.id}/activate`,
        { approvalReference: { $gt: '' } },
      ],
      [
        'post',
        `/fixture/admin/food-safety-rules/${rule.id}/activate`,
        { approvalReference: 'x', activatedBy: 'y' },
      ],
      [
        'post',
        `/fixture/admin/food-safety-rules/${rule.id}/activate`,
        { approvalReference: ['a'] },
      ],
    ];
    for (const [method, path, body] of attempts) {
      const res = await client[method](path).send(body);
      expect(res.status, `${path} ${JSON.stringify(body)}`).toBe(400);
    }
    const stored = await FoodSafetyRule.find().lean();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ version: 1, active: false });
    expect(auditLog.map((e) => e.action)).toEqual(['food_safety_rule.created']);
  });

  it('refuses any field on deactivate instead of ignoring it; an empty body still works', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    expect((await activate(client, rule.id)).status).toBe(200);
    const path = `/fixture/admin/food-safety-rules/${rule.id}/deactivate`;
    for (const body of [{ active: true }, { reason: 'x' }, { $set: { active: true } }]) {
      expect((await client.post(path).send(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await FoodSafetyRule.countDocuments({ active: true })).toBe(1);
    expect((await client.post(path)).status).toBe(200);
    expect(await FoodSafetyRule.countDocuments({ active: true })).toBe(0);
  });
  it('rolls back create, version, activate and deactivate when the audit write fails', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    const failing = async (send) => {
      auditFails = true;
      try {
        return (await send()).status;
      } finally {
        auditFails = false;
      }
    };
    expect(
      await failing(() =>
        client.post('/fixture/admin/food-safety-rules').send(ruleBody({ storage: 'refrigerated' })),
      ),
    ).toBe(500);
    expect(
      await failing(() =>
        client
          .post(`/fixture/admin/food-safety-rules/${rule.id}/versions`)
          .send({ basis: 'label_use_by_date', citations: [binding], rationale: 'v2' }),
      ),
    ).toBe(500);
    expect(await failing(() => activate(client, rule.id))).toBe(500);
    expect(await FoodSafetyRule.countDocuments()).toBe(1);
    expect(await FoodSafetyRule.countDocuments({ active: true })).toBe(0);
    expect((await activate(client, rule.id)).status).toBe(200);
    expect(
      await failing(() =>
        client.post(`/fixture/admin/food-safety-rules/${rule.id}/deactivate`).send({}),
      ),
    ).toBe(500);
    expect(await FoodSafetyRule.countDocuments({ active: true })).toBe(1);
  });

  it('no non-admin role reaches any write, even with a valid id and body', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const rule = await createRule(client);
    for (const role of ['donor', 'ngo', 'volunteer', 'partner']) {
      const extra = role === 'partner' ? { partnerType: 'compost' } : {};
      const { token } = await signIn(a, { role, ...extra });
      const other = api(a, token);
      expect(
        (await other.post('/fixture/admin/food-safety-rules').send(ruleBody({ storage: 'frozen' })))
          .status,
        role,
      ).toBe(403);
      expect((await activate(other, rule.id)).status, role).toBe(403);
      expect(
        (await other.post(`/fixture/admin/food-safety-rules/${rule.id}/deactivate`).send({}))
          .status,
        role,
      ).toBe(403);
    }
    expect(await FoodSafetyRule.countDocuments()).toBe(1);
    expect(await FoodSafetyRule.countDocuments({ active: true })).toBe(0);
  });

  it('never lets an inactive, uncited or deactivated rule reach donors', async () => {
    const a = app();
    const { client } = await adminClient(a);
    const { token } = await signIn(a, { role: 'donor' });
    const donor = api(a, token);
    const cited = await createRule(client);
    await createRule(client, { storage: 'refrigerated', citations: [guidance] });
    expect((await donor.get('/fixture/food-safety-rules')).body.rules).toEqual([]);
    await activate(client, cited.id);
    expect((await donor.get('/fixture/food-safety-rules')).body.rules).toHaveLength(1);
    await client.post(`/fixture/admin/food-safety-rules/${cited.id}/deactivate`).send({});
    expect((await donor.get('/fixture/food-safety-rules')).body.rules).toEqual([]);
  });
});

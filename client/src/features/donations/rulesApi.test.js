import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api.js';
import { setSession } from '../../stores/authStore.js';
import { mockApi, userFixture } from '../../test/mockApi.js';
import {
  activateRule,
  createRule,
  createRuleVersion,
  deactivateRule,
  fetchActiveRules,
  fetchRules,
} from './rulesApi.js';

beforeEach(() => {
  vi.unstubAllGlobals();
  setSession({ accessToken: 'tok', user: userFixture({ role: 'admin' }) });
});

describe('rulesApi', () => {
  it('reads donor and admin lists from the mounted paths', async () => {
    const { calls } = mockApi({
      'GET /food-safety-rules': { body: { rules: [] } },
      'GET /admin/food-safety-rules': { body: { rules: [{ id: 'r1' }] } },
    });
    expect(await fetchActiveRules()).toEqual([]);
    expect(await fetchRules()).toEqual([{ id: 'r1' }]);
    await fetchRules({ active: false });
    expect(calls.map((c) => c.path)).toEqual([
      '/food-safety-rules',
      '/admin/food-safety-rules',
      '/admin/food-safety-rules?active=false',
    ]);
    expect(calls[0].headers.Authorization).toBe('Bearer tok');
  });

  it('sends exactly the documented bodies for writes', async () => {
    const rule = { id: 'r1', active: false };
    const { calls } = mockApi({
      'POST /admin/food-safety-rules': { status: 201, body: { rule } },
      'POST /admin/food-safety-rules/:id/versions': { status: 201, body: { rule } },
      'POST /admin/food-safety-rules/:id/activate': { body: { rule: { ...rule, active: true } } },
      'POST /admin/food-safety-rules/:id/deactivate': { body: { rule } },
    });
    await createRule({ category: 'cooked_meal' });
    await createRuleVersion('r1', { basis: 'x' });
    expect((await activateRule('r1', 'REF-1')).active).toBe(true);
    await deactivateRule('r1');
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      ['/admin/food-safety-rules', { category: 'cooked_meal' }],
      ['/admin/food-safety-rules/r1/versions', { basis: 'x' }],
      ['/admin/food-safety-rules/r1/activate', { approvalReference: 'REF-1' }],
      ['/admin/food-safety-rules/r1/deactivate', {}],
    ]);
  });

  it('encodes ids so a crafted id cannot change the path', async () => {
    const { calls } = mockApi({
      'POST /admin/food-safety-rules/:id/deactivate': { body: { rule: {} } },
    });
    await deactivateRule('a/b?c');
    expect(calls[0].path).toBe('/admin/food-safety-rules/a%2Fb%3Fc/deactivate');
  });

  it('surfaces server refusals as ApiError codes', async () => {
    mockApi({
      'POST /admin/food-safety-rules/:id/activate': {
        status: 400,
        body: { error: { code: 'CITATION_BINDING_REQUIRED' } },
      },
    });
    const error = await activateRule('r1', 'REF').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: 'CITATION_BINDING_REQUIRED' });
  });
});

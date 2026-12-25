import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderApp } from '../../test/renderApp.jsx';
import { mockApi, publicConfig, signedOutRefresh, userFixture } from '../../test/mockApi.js';
import { navigationFor } from '../../components/layout/navigation.js';
import { axeViolations } from '../../test/axe.js';
import { PostFoodPage, POST_FOOD_LABELS, approvedDeclaration } from './PostFoodPage.jsx';
import { FORM_LABELS } from './copy.js';
import { DECLARATION_VERSIONS } from '@annmitra/shared';

/* Donor Post food route (owner-approved 2026-12-22): routed, but permanently fail-closed. */

const signedInAs = (user, extra = {}) => ({
  'GET /config/public': publicConfig,
  'POST /auth/refresh': { body: { accessToken: 't', user } },
  'GET /users/me': {
    body: { profile: { ...user, location: null, organizationId: null, vehicleCapacityKg: null } },
  },
  'GET /food-safety-rules': { body: { rules: [] } },
  ...extra,
});
const isPost = (c) => c.method === 'POST' && c.path.startsWith('/donations');

describe('Post food route (fail-closed)', { timeout: 20_000 }, () => {
  it('opens for a donor at the direct URL, closed, and sends nothing', async () => {
    const { calls } = mockApi(signedInAs(userFixture({ role: 'donor' })));
    const view = renderApp('/donations/new');
    expect(
      await screen.findByRole('heading', { level: 1, name: POST_FOOD_LABELS.title }),
    ).toBeInTheDocument();
    // The 2026-12-v1 declaration exists; with no active rule the form says so and stays closed.
    expect(await screen.findByText(FORM_LABELS.noRules)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
    expect(calls.some((c) => c.path === '/food-safety-rules')).toBe(true);
    expect(calls.some(isPost)).toBe(false);
    expect(await axeViolations(view.container)).toEqual([]);
  });

  it('pressing Enter in a field submits nothing: no request, no error summary', async () => {
    const user = userEvent.setup();
    const { calls } = mockApi(signedInAs(userFixture({ role: 'donor' })));
    renderApp('/donations/new');
    const field = await screen.findByLabelText(FORM_LABELS.servings);
    await user.type(field, '12{Enter}');
    expect(screen.queryByText(/Fix \d+ problems?/)).not.toBeInTheDocument();
    expect(calls.some(isPost)).toBe(false);
  });

  it('shows "not available" to every other role and never reads the rules', async () => {
    for (const role of ['ngo', 'partner', 'volunteer', 'admin']) {
      const { calls } = mockApi(signedInAs(userFixture({ role })));
      const view = renderApp('/donations/new');
      expect(
        await screen.findByRole('heading', { name: 'Not available for your account' }),
        role,
      ).toBeInTheDocument();
      expect(
        calls.some((c) => c.path === '/food-safety-rules'),
        role,
      ).toBe(false);
      view.unmount();
    }
  });

  it('sends a signed-out visitor to sign in', async () => {
    const { calls } = mockApi({
      'GET /config/public': publicConfig,
      'POST /auth/refresh': signedOutRefresh,
    });
    renderApp('/donations/new');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/food-safety-rules')).toBe(false);
  });

  it('is in navigation for donors only, right after Dashboard', () => {
    expect(
      navigationFor('donor')
        .map((i) => i.to)
        .slice(0, 2),
    ).toEqual(['/', '/donations/new']);
    for (const role of ['ngo', 'partner', 'volunteer', 'admin']) {
      expect(
        navigationFor(role).some((i) => i.to === '/donations/new'),
        role,
      ).toBe(false);
    }
  });
});

describe('PostFoodPage states', () => {
  const page = (api, declarations) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PostFoodPage api={api} declarations={declarations} />
      </QueryClientProvider>,
    );

  it('stays closed even with an active rule and a (test-only) declaration: no submit path', async () => {
    const api = {
      fetchActiveRules: vi.fn(async () => [
        { category: 'packaged_sealed', storage: 'room_temperature' },
      ]),
    };
    page(api, { 'fixture-v1': 'Fixture text, not approved wording.' });
    expect(await screen.findByText(FORM_LABELS.notConnected)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
  });

  it.each([
    ['not an array', { rules: 'x' }],
    ['null entries', [null, undefined, 7]],
    ['empty objects', [{}]],
    ['unknown values', [{ category: 'anything', storage: 'room_temperature' }]],
    ['missing storage', [{ category: 'packaged_sealed' }]],
  ])('malformed rule data (%s) never opens the form or crashes it', async (_, rules) => {
    page(
      { fetchActiveRules: vi.fn(async () => rules) },
      { 'fixture-v1': 'Fixture, not approved.' },
    );
    expect(await screen.findByText(FORM_LABELS.noRules)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
  });

  it('offers a retry when the rules cannot be read', async () => {
    const user = userEvent.setup();
    const api = {
      fetchActiveRules: vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'X' }))
        .mockResolvedValueOnce([]),
    };
    page(api, {});
    await user.click(await screen.findByRole('button', { name: POST_FOOD_LABELS.retry }));
    expect(await screen.findByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
    expect(api.fetchActiveRules).toHaveBeenCalledTimes(2);
  });

  it('ignores a forced submit event while closed: nothing validated or sent', async () => {
    const api = { fetchActiveRules: vi.fn(async () => []) };
    const { container } = page(api, {});
    await screen.findByRole('button', { name: FORM_LABELS.post });
    fireEvent.submit(container.querySelector('form'));
    expect(screen.queryByText(/Fix \d+ problems?/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uses only the shared declaration map: 2026-12-v1 with its complete text', () => {
    const declaration = approvedDeclaration();
    expect(declaration.version).toBe('2026-12-v1');
    expect(declaration.text).toBe(DECLARATION_VERSIONS['2026-12-v1']);
    expect(declaration.text).toMatch(/^I confirm that I am authorised to donate this food/);
    expect(declaration.text).toMatch(
      /I remain responsible for the information and food I provide\.$/,
    );
  });

  it('shows the complete 2026-12-v1 declaration before its checkbox, and still cannot post', async () => {
    const api = {
      fetchActiveRules: vi.fn(async () => [
        { category: 'packaged_sealed', storage: 'room_temperature' },
      ]),
    };
    page(api, DECLARATION_VERSIONS);
    const text = await screen.findByText(DECLARATION_VERSIONS['2026-12-v1']);
    const checkbox = screen.getByRole('checkbox', { name: FORM_LABELS.acceptDeclaration });
    // The whole text comes before the checkbox in document order.
    expect(text.compareDocumentPosition(checkbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(FORM_LABELS.notConnected)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
  });
});

import { describe, expect, it } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../../test/renderApp.jsx';
import { mockApi, publicConfig, signedOutRefresh, userFixture } from '../../test/mockApi.js';
import hi from '../../i18n/locales/hi.js';
import pa from '../../i18n/locales/pa.js';
import { axeViolations } from '../../test/axe.js';
import { navigationFor } from '../../components/layout/navigation.js';

/* Integration patch 4 (PHASE-4-PLAN §20): the admin food-safety rules page is routed. */

const signedInAs = (user) => ({
  'GET /config/public': publicConfig,
  'POST /auth/refresh': { body: { accessToken: 't', user } },
  'GET /users/me': {
    body: { profile: { ...user, location: null, organizationId: null, vehicleCapacityKg: null } },
  },
});

describe('admin food-safety rules page (patch 4)', () => {
  it('shows only for admins in navigation', () => {
    const paths = (role) => navigationFor(role).map((item) => item.to);
    expect(paths('admin')).toContain('/admin/food-safety-rules');
    for (const role of ['donor', 'ngo', 'partner', 'volunteer', undefined]) {
      expect(paths(role)).not.toContain('/admin/food-safety-rules');
    }
  });

  it('loads the live admin list and shows the fail-closed empty state, accessibly', async () => {
    const admin = userFixture({ role: 'admin', name: 'Admin' });
    const { calls } = mockApi({
      ...signedInAs(admin),
      'GET /admin/food-safety-rules': { body: { rules: [] } },
    });
    const { container } = renderApp('/admin/food-safety-rules');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Food-safety rules' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Posting is closed for every food/)).toBeInTheDocument();
    expect(screen.getByText(/does not inspect, test, certify or guarantee/)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === '/admin/food-safety-rules')).toHaveLength(1);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('creates a rule through the live API, inactive, with no state fields, then reloads', async () => {
    const admin = userFixture({ role: 'admin', name: 'Admin' });
    let saved = false;
    const { calls } = mockApi({
      ...signedInAs(admin),
      'GET /admin/food-safety-rules': () => ({
        body: {
          rules: saved
            ? [
                {
                  id: 'r1',
                  category: 'packaged_sealed',
                  storage: 'room_temperature',
                  basis: 'label_use_by_date',
                  version: 1,
                  active: false,
                  citations: [{ binding: true }],
                },
              ]
            : [],
        },
      }),
      'POST /admin/food-safety-rules': () => {
        saved = true;
        return { status: 201, body: { rule: { id: 'r1' } } };
      },
    });
    renderApp('/admin/food-safety-rules');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New rule' }));
    expect(screen.getByRole('heading', { level: 3, name: 'New rule' })).toHaveFocus();
    await user.selectOptions(screen.getByLabelText('Food'), 'packaged_sealed');
    await user.selectOptions(screen.getByLabelText('Storage'), 'room_temperature');
    await user.selectOptions(screen.getByLabelText('Basis'), 'label_use_by_date');
    await user.type(screen.getByLabelText('Source'), 'Fixture regulation');
    await user.type(screen.getByLabelText('Exact provision'), 'Reg 1');
    fireEvent.change(screen.getByLabelText('Published on'), { target: { value: '2020-01-01' } });
    await user.type(screen.getByLabelText('Official URL (https)'), 'https://example.org/reg.pdf');
    await user.click(screen.getByLabelText('Binding regulation (not guidance)'));
    await user.type(screen.getByLabelText('Rationale'), 'Fixture');
    await user.click(screen.getByRole('button', { name: 'Save inactive rule' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved as an inactive rule.');
    const post = calls.find((c) => c.method === 'POST' && c.path === '/admin/food-safety-rules');
    expect(post.body).toMatchObject({ category: 'packaged_sealed', storage: 'room_temperature' });
    for (const key of ['active', 'version', 'approvalReference'])
      expect(post.body).not.toHaveProperty(key);
    expect(await screen.findAllByRole('row')).toHaveLength(2);
  });
  it('refuses non-admins without calling the admin API', async () => {
    const donor = userFixture({ role: 'donor' });
    const { calls } = mockApi(signedInAs(donor));
    renderApp('/admin/food-safety-rules');
    expect(await screen.findByRole('heading', { level: 1 })).not.toHaveTextContent(
      'Food-safety rules',
    );
    expect(calls.some((c) => c.path.startsWith('/admin/'))).toBe(false);
  });
});

// These tests render the whole app (one renders it once per role), which took 5.5–6.3 s under
// full-suite memory pressure on 2026-12-22 and exceeded the 5 s default; the assertions are
// unchanged, only the time allowed.
describe(
  'admin food-safety rules page: access and navigation (patch 4 verification)',
  { timeout: 20_000 },
  () => {
    it('sends a signed-out visitor at the direct URL to sign in, without calling the rule API', async () => {
      const { calls } = mockApi({
        'GET /config/public': publicConfig,
        'POST /auth/refresh': signedOutRefresh,
      });
      renderApp('/admin/food-safety-rules');
      expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
      expect(calls.some((c) => c.path.startsWith('/admin/'))).toBe(false);
    });

    it('shows "not available" to every non-admin role at the direct URL', async () => {
      for (const role of ['donor', 'ngo', 'partner', 'volunteer']) {
        const { calls } = mockApi(signedInAs(userFixture({ role })));
        const view = renderApp('/admin/food-safety-rules');
        expect(
          await screen.findByRole('heading', { name: 'Not available for your account' }),
          role,
        ).toBeInTheDocument();
        expect(
          calls.some((c) => c.path.startsWith('/admin/')),
          role,
        ).toBe(false);
        view.unmount();
      }
    });

    it('the admin navigation link is rendered, keyboard reachable, and opens the page', async () => {
      const admin = userFixture({ role: 'admin', name: 'Admin' });
      mockApi({
        ...signedInAs(admin),
        'GET /admin/overview': { body: { pendingOrganizations: 0, pendingVolunteers: 0 } },
        'GET /admin/food-safety-rules': { body: { rules: [] } },
      });
      renderApp('/');
      const links = await screen.findAllByRole('link', { name: 'Food-safety rules' });
      expect(links[0]).toHaveAttribute('href', '/admin/food-safety-rules');
      links[0].focus();
      expect(links[0]).toHaveFocus();
      await userEvent.click(links[0]);
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Food-safety rules' }),
      ).toBeInTheDocument();
    });

    it('adds no Hindi or Punjabi label: drafts fall back to English (ADR-0009)', () => {
      expect(hi.nav).not.toHaveProperty('adminFoodSafetyRules');
      expect(pa.nav).not.toHaveProperty('adminFoodSafetyRules');
    });
  },
);

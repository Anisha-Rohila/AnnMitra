import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../../test/renderApp.jsx';
import { mockApi, publicConfig, signedOutRefresh, userFixture } from '../../test/mockApi.js';
import { axeViolations } from '../../test/axe.js';
import { navigationFor } from '../../components/layout/navigation.js';
import { LIST_LABELS } from './DonationList.jsx';

/* Integration patch 6 (PHASE-4-PLAN §22): the donor "My listings" page. Needs patches 2 and 3. */

const signedInAs = (user) => ({
  'GET /config/public': publicConfig,
  'POST /auth/refresh': { body: { accessToken: 't', user } },
  'GET /users/me': {
    body: { profile: { ...user, location: null, organizationId: null, vehicleCapacityKg: null } },
  },
});

const listing = (id, status = 'listed') => ({
  id,
  status,
  items: [{ name: `Biscuits ${id}`, category: 'packaged_sealed' }],
  servings: 10,
  storage: 'room_temperature',
  safeUntil: '2026-12-23T18:30:00.000Z',
  pickupWindow: { start: '2026-12-23T04:30:00.000Z', end: '2026-12-23T06:30:00.000Z' },
});
const page = (items) => ({
  body: {
    items,
    total: items.length,
    page: 1,
    pageSize: 20,
    serverTime: '2026-12-23T12:00:00.000Z',
  },
});

describe('donor "My listings" page (patch 6)', () => {
  it('is in navigation for donors only', () => {
    const paths = (role) => navigationFor(role).map((item) => item.to);
    expect(paths('donor')).toContain('/donations/mine');
    for (const role of ['admin', 'ngo', 'partner', 'volunteer', undefined]) {
      expect(paths(role)).not.toContain('/donations/mine');
    }
  });

  it('lists the donor listings with the disclaimer, accessibly', async () => {
    const donor = userFixture({ role: 'donor' });
    mockApi({
      ...signedInAs(donor),
      'GET /donations/mine': page([listing('a'), listing('b', 'cancelled')]),
    });
    const { container } = renderApp('/donations/mine');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'My listings' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Biscuits a')).toBeInTheDocument();
    // The disclaimer is shown once per listing (DonationSummary), not repeated by the page.
    expect(screen.getAllByText(/does not inspect, test, certify or guarantee/)).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: LIST_LABELS.cancel })).toHaveLength(1);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('after a cancel that loses a race (409), shows the reason and reloads the real state', async () => {
    const donor = userFixture({ role: 'donor' });
    let cancelled = false;
    const { calls } = mockApi({
      ...signedInAs(donor),
      'GET /donations/mine': () => page([listing('a', cancelled ? 'expired' : 'listed')]),
      'POST /donations/a/cancel': () => {
        cancelled = true;
        return { status: 409, body: { error: { code: 'DONATION_STATE_CONFLICT' } } };
      },
    });
    renderApp('/donations/mine');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: LIST_LABELS.cancel }));
    await user.click(screen.getByRole('button', { name: LIST_LABELS.confirm }));
    expect(await screen.findByText('Use-by time passed')).toBeInTheDocument();
    expect(calls.filter((c) => c.path === '/donations/mine')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: LIST_LABELS.cancel })).toBeNull();
  });

  it('after a reload, counts down from the new response, not from when the page opened', async () => {
    const donor = userFixture({ role: 'donor' });
    let device = Date.parse('2026-12-23T12:00:00.000Z'); // the device clock matches the server
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => device);
    let cancelled = false;
    try {
      mockApi({
        ...signedInAs(donor),
        'GET /donations/mine': () => {
          const response = page([listing('a', cancelled ? 'cancelled' : 'listed'), listing('b')]);
          return { body: { ...response.body, serverTime: new Date(device).toISOString() } };
        },
        'POST /donations/a/cancel': () => {
          cancelled = true;
          return { body: { donation: listing('a', 'cancelled') } };
        },
      });
      renderApp('/donations/mine');
      expect(await screen.findAllByText('6 h 30 min')).toHaveLength(2);
      device += 10 * 60_000; // ten minutes later the donor cancels "a", which reloads the list
      const user = userEvent.setup();
      await user.click(screen.getAllByRole('button', { name: LIST_LABELS.cancel })[0]);
      await user.click(screen.getByRole('button', { name: LIST_LABELS.confirm }));
      expect(await screen.findByText('Cancelled')).toBeInTheDocument();
      // "b" has 6 h 20 min left. Pairing the reloaded server time with the time the page
      // opened would take the ten minutes off twice and show 6 h 10 min.
      await waitFor(() => expect(screen.getByText('6 h 20 min')).toBeInTheDocument());
      expect(screen.queryByText('6 h 10 min')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  // The app retries a 5xx twice with backoff (Phase 2 query client), so the error shows after
  // the third failure.
  it('shows the load error with a working retry', { timeout: 15_000 }, async () => {
    const donor = userFixture({ role: 'donor' });
    let attempts = 0;
    mockApi({
      ...signedInAs(donor),
      'GET /donations/mine': () => {
        attempts += 1;
        return attempts <= 3 ? { status: 503, body: { error: { code: 'X' } } } : page([]);
      },
    });
    renderApp('/donations/mine');
    await userEvent.click(
      await screen.findByRole('button', { name: LIST_LABELS.retry }, { timeout: 8_000 }),
    );
    expect(await screen.findByText(LIST_LABELS.empty)).toBeInTheDocument();
  });

  it('refuses other roles and signed-out visitors without calling the donation API', async () => {
    for (const role of ['admin', 'ngo', 'volunteer']) {
      const { calls } = mockApi(signedInAs(userFixture({ role })));
      const view = renderApp('/donations/mine');
      expect(
        await screen.findByRole('heading', { name: 'Not available for your account' }),
        role,
      ).toBeInTheDocument();
      expect(
        calls.some((c) => c.path.startsWith('/donations')),
        role,
      ).toBe(false);
      view.unmount();
    }
    const { calls } = mockApi({
      'GET /config/public': publicConfig,
      'POST /auth/refresh': signedOutRefresh,
    });
    renderApp('/donations/mine');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/donations'))).toBe(false);
  });
});

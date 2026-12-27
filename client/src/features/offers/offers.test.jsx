import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { POLL_INTERVAL_MS } from '@annmitra/shared';
import { renderApp } from '../../test/renderApp.jsx';
import { mockApi, publicConfig, userFixture } from '../../test/mockApi.js';
import { axeViolations } from '../../test/axe.js';
import { navigationFor } from '../../components/layout/navigation.js';
import { MY_OFFERS_QUERY_KEY, OffersPage } from './OffersPage.jsx';
import { AllocationPage } from './AllocationPage.jsx';

/* Phase 5 client (ADR-0016): NGO offers and the admin allocation view, polled at 15 s. */

const signedInAs = (user) => ({
  'GET /config/public': publicConfig,
  'POST /auth/refresh': { body: { accessToken: 't', user } },
  'GET /users/me': {
    body: { profile: { ...user, location: null, organizationId: null, vehicleCapacityKg: null } },
  },
});

const offer = (id, status = 'open') => ({
  id,
  status,
  expiresAt: '2026-12-23T12:05:00.000Z',
  distanceKm: 2.5,
  donation: { id: `d-${id}`, status: 'listed', items: [{ name: `Rice ${id}` }], servings: 20 },
});

describe('Phase 5 navigation', () => {
  it('offers for NGOs only; allocation for admins only', () => {
    const paths = (role) => navigationFor(role).map((item) => item.to);
    expect(paths('ngo')).toContain('/offers');
    expect(paths('admin')).toContain('/admin/allocation');
    for (const role of ['donor', 'partner', 'volunteer', 'admin']) {
      expect(paths(role)).not.toContain('/offers');
    }
    for (const role of ['donor', 'ngo', 'partner', 'volunteer']) {
      expect(paths(role)).not.toContain('/admin/allocation');
    }
  });
});

describe('NGO offers page', () => {
  it('polls every 15 seconds (decision 7)', () => {
    expect(POLL_INTERVAL_MS).toBe(15_000);
    expect(MY_OFFERS_QUERY_KEY).toEqual(['offers', 'mine']);
    // The page passes POLL_INTERVAL_MS as TanStack Query's refetchInterval.
    expect(OffersPage.toString()).toContain('refetchInterval');
    expect(AllocationPage.toString()).toContain('refetchInterval');
  });

  it('lists own offers without scores, accessibly, and accepts', async () => {
    const ngo = userFixture({ role: 'ngo' });
    const { calls } = mockApi({
      ...signedInAs(ngo),
      'GET /offers/mine': { body: { offers: [offer('a'), offer('b', 'declined')] } },
      'POST /offers/:id/accept': { body: { offer: offer('a', 'accepted') } },
    });
    const { container } = renderApp('/offers');
    expect(await screen.findByText(/Rice a/)).toBeInTheDocument();
    expect(screen.queryByText(/score/i)).toBeNull();
    expect(await axeViolations(container)).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/offers/a/accept')).toBe(true));
    // No food-posting request is ever made from this page.
    expect(calls.some((c) => c.method === 'POST' && c.path === '/donations')).toBe(false);
  });

  it('requires a note for other and quality_concern before declining', async () => {
    const ngo = userFixture({ role: 'ngo' });
    const { calls } = mockApi({
      ...signedInAs(ngo),
      'GET /offers/mine': { body: { offers: [offer('a')] } },
      'POST /offers/:id/decline': { body: { offer: offer('a', 'declined') } },
    });
    renderApp('/offers');
    await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    await userEvent.selectOptions(screen.getByLabelText('Reason'), 'quality_concern');
    await userEvent.click(screen.getByRole('button', { name: 'Decline offer' }));
    expect(await screen.findByText('Add a note for this reason.')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/offers/a/decline')).toBe(false);
    await userEvent.type(screen.getByLabelText('Note (required)'), 'Smelled off');
    await userEvent.click(screen.getByRole('button', { name: 'Decline offer' }));
    await waitFor(() => {
      const call = calls.find((c) => c.path === '/offers/a/decline');
      expect(call?.body).toEqual({ reason: 'quality_concern', note: 'Smelled off' });
    });
  });

  it('shows the safety re-check message on a 422', async () => {
    const ngo = userFixture({ role: 'ngo' });
    mockApi({
      ...signedInAs(ngo),
      'GET /offers/mine': { body: { offers: [offer('a')] } },
      'POST /offers/:id/accept': {
        status: 422,
        body: { error: { code: 'SAFETY_RECHECK_FAILED' } },
      },
    });
    renderApp('/offers');
    await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    expect(await screen.findByText(/did not pass a safety re-check/)).toBeInTheDocument();
  });
});

describe('admin allocation page', () => {
  const donation = (id, status) => ({
    id,
    status,
    allocationRound: 2,
    items: [{ name: `Dal ${id}` }],
  });

  it('offers relist only for review_required; unallocated is view only', async () => {
    const admin = userFixture({ role: 'admin' });
    const { calls } = mockApi({
      ...signedInAs(admin),
      'GET /admin/allocation/donations': (_body, call) => ({
        body: {
          donations: call.path.includes('unallocated')
            ? [donation('u', 'unallocated')]
            : [donation('r', 'review_required')],
        },
      }),
      'POST /admin/donations/:id/relist': { body: { donation: donation('r', 'listed') } },
    });
    renderApp('/admin/allocation');
    expect(await screen.findByText('Dal r')).toBeInTheDocument();
    expect(screen.getByText('Allocation round 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Relist' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/admin/donations/r/relist')).toBe(true),
    );

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'unallocated');
    expect(await screen.findByText('Dal u')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Relist' })).toBeNull();
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
  });
});

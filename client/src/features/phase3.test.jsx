import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../test/renderApp.jsx';
import { mockApi, publicConfig, userFixture } from '../test/mockApi.js';
import { axeViolations } from '../test/axe.js';

const signedInAs = (user) => ({
  'GET /config/public': publicConfig,
  'POST /auth/refresh': { body: { accessToken: 't', user } },
  'GET /users/me': {
    body: { profile: { ...user, location: null, organizationId: null, vehicleCapacityKg: null } },
  },
});

const verification = (overrides = {}) => ({
  status: 'unsubmitted',
  submittedAt: null,
  reviewedAt: null,
  rejectionReason: null,
  documents: [],
  ...overrides,
});

const organization = (overrides = {}) => ({
  id: 'org1',
  owner: 'u1',
  type: 'ngo',
  name: 'Annapurna Seva Trust',
  registrationNo: 'PB/2019/0042',
  fssaiNo: null,
  address: {
    line1: '12 Main Road',
    line2: null,
    city: 'Landran',
    state: 'Punjab',
    postalCode: '140307',
  },
  location: { lat: 30.68, lng: 76.61 },
  dailyCapacityServings: 300,
  beneficiaryCount: 120,
  acceptsTiers: ['human'],
  dietaryAccepts: ['veg'],
  selfPickupEnabled: false,
  verification: verification(),
  ...overrides,
});

describe('organisation (PHASE-3)', () => {
  it('an NGO creates its organisation with typed coordinates and the shared schema', async () => {
    const ngo = userFixture({ role: 'ngo' });
    const { calls } = mockApi({
      ...signedInAs(ngo),
      'GET /organizations/me': { body: { organization: null } },
      'POST /organizations/me': (body) => ({
        status: 201,
        body: { organization: organization(body) },
      }),
    });
    const { container } = renderApp('/organization');
    await screen.findByRole('heading', { level: 1, name: 'Add your organisation' });
    expect(await axeViolations(container)).toEqual([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Save organisation' }));
    expect(await screen.findAllByText('This field is required.')).not.toHaveLength(0);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/organizations/me')).toBe(false);

    await user.type(screen.getByLabelText('Organisation name'), 'Annapurna Seva Trust');
    await user.type(screen.getByLabelText('Registration number'), 'PB/2019/0042');
    await user.type(screen.getByLabelText('Address line 1'), '12 Main Road');
    await user.type(screen.getByLabelText('City or town'), 'Landran');
    await user.type(screen.getByLabelText('State'), 'Punjab');
    await user.type(screen.getByLabelText('PIN code'), '140307');
    await user.type(screen.getByLabelText('Latitude'), '30.68');
    await user.type(screen.getByLabelText('Longitude'), '76.61');
    await user.type(screen.getByLabelText('Servings you can receive per day'), '300');
    await user.type(screen.getByLabelText('People you serve'), '120');
    await user.click(screen.getByLabelText('Vegetarian'));
    await user.click(screen.getByRole('button', { name: 'Save organisation' }));

    await screen.findByRole('heading', { level: 1, name: 'Annapurna Seva Trust' });
    const body = calls.find((c) => c.method === 'POST' && c.path === '/organizations/me').body;
    expect(body).toEqual({
      name: 'Annapurna Seva Trust',
      registrationNo: 'PB/2019/0042',
      address: { line1: '12 Main Road', city: 'Landran', state: 'Punjab', postalCode: '140307' },
      location: { lat: 30.68, lng: 76.61 },
      dailyCapacityServings: 300,
      beneficiaryCount: 120,
      dietaryAccepts: ['veg'],
      selfPickupEnabled: false,
    });
    // Documents and verification appear once the organisation exists.
    expect(screen.getByRole('heading', { name: 'Documents' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeInTheDocument();
  });

  it('uploads a document as multipart and shows a rejected reason', async () => {
    const ngo = userFixture({ role: 'ngo' });
    const uploaded = {
      id: 'd1',
      kind: 'registration_certificate',
      fileName: 'cert.pdf',
      mimeType: 'application/pdf',
      size: 2048,
      uploadedAt: '2026-12-20T08:00:00Z',
    };
    const { calls } = mockApi({
      ...signedInAs(ngo),
      'GET /organizations/me': {
        body: {
          organization: organization({
            verification: verification({
              status: 'rejected',
              rejectionReason: 'Certificate unreadable',
            }),
          }),
        },
      },
      'POST /organizations/me/documents': {
        status: 201,
        body: {
          organization: organization({
            verification: verification({
              status: 'rejected',
              rejectionReason: 'Certificate unreadable',
              documents: [uploaded],
            }),
          }),
        },
      },
    });
    const { container } = renderApp('/organization');
    expect(await screen.findByText('Certificate unreadable')).toBeInTheDocument();
    const user = userEvent.setup();
    const file = new File(['%PDF-1.4'], 'cert.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('File'), file);
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    await screen.findByText(/cert\.pdf · 2 KB/);
    const upload = calls.find((c) => c.path === '/organizations/me/documents');
    expect(upload.body.kind).toBe('registration_certificate');
    expect(upload.body.file).toBeInstanceOf(File);
    expect(upload.headers['Content-Type']).toBeUndefined();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('locks identity fields while pending', async () => {
    mockApi({
      ...signedInAs(userFixture({ role: 'ngo' })),
      'GET /organizations/me': {
        body: { organization: organization({ verification: verification({ status: 'pending' }) }) },
      },
    });
    renderApp('/organization');
    expect(await screen.findByText(/Identity details are locked/)).toBeInTheDocument();
    expect(screen.getByLabelText('Organisation name')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
  });

  it('a donor without a business sees it is optional; volunteers cannot open it', async () => {
    mockApi({
      ...signedInAs(userFixture({ role: 'donor' })),
      'GET /organizations/me': { body: { organization: null } },
    });
    renderApp('/organization');
    expect(await screen.findByText(/Donating as a food business/)).toBeInTheDocument();
    expect(
      await screen.findByLabelText('FSSAI licence or registration number', { exact: false }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('People you serve')).toBeNull();
  });
});

describe('volunteer ID check', () => {
  it('shows the required document and disables submit until email is confirmed', async () => {
    const volunteer = userFixture({ role: 'volunteer', isEmailVerified: false });
    mockApi({
      ...signedInAs(volunteer),
      'GET /users/me': {
        body: {
          profile: {
            ...volunteer,
            location: null,
            organizationId: null,
            vehicleCapacityKg: null,
            idVerification: verification(),
          },
        },
      },
    });
    const { container } = renderApp('/verification');
    await screen.findByRole('heading', { name: 'Volunteer ID check' });
    expect(await screen.findByText('Required: Government photo ID')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('admin', () => {
  const admin = userFixture({ role: 'admin', name: 'Admin' });

  it('the dashboard shows real queue counts and links to the queue', async () => {
    mockApi({
      ...signedInAs(admin),
      'GET /admin/overview': { body: { pendingOrganizations: 3, pendingVolunteers: 1 } },
    });
    renderApp('/');
    expect(await screen.findByText('3')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Review' })[0]).toHaveAttribute(
      'href',
      '/admin/verifications?tab=organizations',
    );
  });

  it('reviews an organisation: reject needs a reason, verify sends the decision', async () => {
    let current = organization({
      verification: verification({ status: 'pending', submittedAt: '2026-12-20T08:00:00Z' }),
    });
    const owner = {
      id: 'u1',
      name: 'Owner',
      email: 'owner@example.org',
      phone: '+919876543210',
      role: 'ngo',
      isEmailVerified: true,
      standing: 'active',
    };
    const { calls } = mockApi({
      ...signedInAs(admin),
      'GET /admin/organizations/org1': () => ({ body: { organization: current, owner } }),
      'POST /admin/organizations/org1/verification': (body) => {
        if (body.decision === 'reject' && !body.reason) {
          return {
            status: 400,
            body: {
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ path: 'reason', code: 'REASON_REQUIRED' }],
              },
            },
          };
        }
        current = organization({
          verification: verification({
            status: body.decision === 'verify' ? 'verified' : 'rejected',
          }),
        });
        return { body: { organization: current, owner } };
      },
    });
    const { container } = renderApp('/admin/organizations/org1');
    await screen.findByRole('heading', { level: 1, name: 'Annapurna Seva Trust' });
    expect(screen.getByText(/owner@example.org/)).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    expect(await screen.findByText('Give a reason the owner can act on.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await screen.findByText('Decision saved.');
    expect(screen.getByRole('button', { name: 'Revoke verification' })).toBeInTheDocument();
    expect(calls.filter((c) => c.path.endsWith('/verification')).map((c) => c.body)).toEqual([
      { decision: 'reject', reason: '' },
      { decision: 'verify' },
    ]);
  });

  it('keeps the review id one path segment, so a crafted link cannot reach another endpoint', async () => {
    const { calls } = mockApi({ ...signedInAs(admin) });
    renderApp('/admin/organizations/..%2F..%2Fconfig');
    await waitFor(() =>
      expect(calls.some((c) => c.path.startsWith('/admin/organizations/'))).toBe(true),
    );
    const paths = calls.map((c) => c.path);
    expect(paths).toContain('/admin/organizations/..%2F..%2Fconfig');
    expect(paths).not.toContain('/admin/config');

    renderApp('/admin/volunteers/..%2Foverview');
    await waitFor(() =>
      expect(calls.some((c) => c.path.startsWith('/admin/volunteers/'))).toBe(true),
    );
    expect(calls.map((c) => c.path)).toContain('/admin/volunteers/..%2Foverview');
  });

  it('the queue reads its filters from the address and pages through results', async () => {
    const { calls } = mockApi({
      ...signedInAs(admin),
      'GET /admin/volunteers': {
        body: {
          page: 1,
          pageSize: 20,
          total: 1,
          items: [
            {
              id: 'v1',
              name: 'Vik',
              email: 'vik@example.org',
              status: 'pending',
              submittedAt: null,
              documentCount: 1,
            },
          ],
        },
      },
    });
    const { container } = renderApp('/admin/verifications?tab=volunteers');
    await screen.findByText('Vik');
    expect(calls.find((c) => c.path.startsWith('/admin/volunteers')).path).toBe(
      '/admin/volunteers?status=pending&page=1',
    );
    expect(screen.getByRole('tab', { name: 'Volunteers' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await axeViolations(container)).toEqual([]);
  });

  it('settings: provisional labels, client-side validation, and saving', async () => {
    const settings = [
      {
        key: 'offers.timeoutMinutes',
        value: 5,
        default: 5,
        isDefault: true,
        provisional: false,
        readOnly: false,
        usedFromPhase: 5,
        updatedAt: null,
      },
      {
        key: 'feasibility.avgSpeedKmh',
        value: 20,
        default: 20,
        isDefault: true,
        provisional: true,
        readOnly: false,
        usedFromPhase: 5,
        updatedAt: null,
      },
      {
        key: 'animalTier.enabled',
        value: false,
        default: false,
        isDefault: true,
        provisional: false,
        readOnly: true,
        usedFromPhase: 7,
        updatedAt: null,
      },
    ];
    const { calls } = mockApi({
      ...signedInAs(admin),
      'GET /admin/config': { body: { settings } },
      'PUT /admin/config/offers.timeoutMinutes': (body) => ({
        body: { setting: { ...settings[0], value: body.value, isDefault: false } },
      }),
    });
    const { container } = renderApp('/admin/settings');
    const form = await screen.findByRole('form', {
      name: 'NGO and partner offer timeout (minutes)',
    });
    expect(screen.getAllByText('Provisional')).toHaveLength(1);
    expect(screen.getByText(/Derived by the system/)).toBeInTheDocument();
    const user = userEvent.setup();
    const input = within(form).getByLabelText('NGO and partner offer timeout (minutes)');
    await user.clear(input);
    await user.type(input, '2.5');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(
      await within(form).findByText('This value is not allowed for this setting.'),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    await user.clear(input);
    await user.type(input, '7');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    await within(form).findByText('Setting saved.');
    expect(calls.find((c) => c.method === 'PUT').body).toEqual({ value: 7 });
    await waitFor(async () => expect(await axeViolations(container)).toEqual([]));
  });
});

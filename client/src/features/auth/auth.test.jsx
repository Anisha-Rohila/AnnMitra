import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../../test/renderApp.jsx';
import { mockApi, publicConfig, signedOutRefresh, userFixture } from '../../test/mockApi.js';
import { axeViolations } from '../../test/axe.js';
import { useAuthStore } from '../../stores/authStore.js';

const base = { 'GET /config/public': publicConfig, 'POST /auth/refresh': signedOutRefresh };

describe('login (PHASE-1 §3.1)', () => {
  it('is accessible, has no phone-code button and sends exactly email, password, rememberMe', async () => {
    const { calls } = mockApi({
      ...base,
      'POST /auth/login': { body: { accessToken: 't', expiresIn: 900, user: userFixture() } },
      'GET /users/me': { body: { profile: userFixture() } },
      'GET /organizations/me': { body: { organization: null } },
    });
    const { container } = renderApp('/login');
    await screen.findByRole('heading', { level: 1, name: 'Welcome back' });
    expect(await axeViolations(container)).toEqual([]);
    expect(screen.queryByText(/one-time code/i)).toBeNull();
    // Role cards are descriptions, not buttons (D14, ADR-0012).
    expect(screen.queryByRole('button', { name: 'Donor' })).toBeNull();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'Asha@Example.org');
    await user.type(screen.getByLabelText('Password'), 'Correct-Horse-9!');
    await user.click(screen.getByLabelText('Keep me signed in on this device'));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await screen.findByRole('heading', { level: 1, name: 'Hello, Asha Verma' });
    const login = calls.find((c) => c.path === '/auth/login');
    expect(Object.keys(login.body).sort()).toEqual(['email', 'password', 'rememberMe']);
    expect(login.body.rememberMe).toBe(true);
  });

  it('shows field errors from the shared schema before calling the server', async () => {
    const { calls } = mockApi(base);
    renderApp('/login');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findAllByText('This field is required.')).not.toHaveLength(0);
    expect(calls.some((c) => c.path === '/auth/login')).toBe(false);
    expect(screen.getByLabelText('Email address')).toHaveAttribute('aria-invalid', 'true');
  });

  it('translates server errors and Retry-After', async () => {
    mockApi({
      ...base,
      'POST /auth/login': {
        status: 429,
        body: { error: { code: 'RATE_LIMITED' } },
        headers: { 'Retry-After': '300' },
      },
    });
    renderApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email address'), 'a@example.org');
    await user.type(screen.getByLabelText('Password'), 'whatever1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 5 min.');
  });
});

describe('registration', () => {
  it('requires a partner type for partners and goes to "check your email"', async () => {
    const { calls } = mockApi({
      ...base,
      'POST /auth/register': { status: 202, body: { status: 'verification_sent' } },
    });
    const { container } = renderApp('/register');
    await screen.findByRole('heading', { name: 'Create your account' });
    expect(await axeViolations(container)).toEqual([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Partner/ }));
    await user.type(screen.getByLabelText('Full name'), 'Green Earth');
    await user.type(screen.getByLabelText('Email address'), 'ge@example.org');
    await user.type(screen.getByLabelText('Mobile number', { exact: false }), '+91 98765 43210');
    await user.type(screen.getByLabelText('Password', { exact: false }), 'Correct-Horse-9!');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Choose a partner type.')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Partner type'), 'compost');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'Check your email' });
    const body = calls.find((c) => c.path === '/auth/register').body;
    expect(body).toMatchObject({ role: 'partner', partnerType: 'compost', phone: '+919876543210' });
  });
});

describe('email links (PHASE-1 §10)', () => {
  it('removes the token from the address before calling verify-email', async () => {
    let urlAtRequest;
    mockApi({
      ...base,
      'POST /auth/verify-email': (body) => {
        urlAtRequest = window.location.href;
        expect(body).toEqual({ token: 'tok123' });
        return { body: { status: 'verified' } };
      },
    });
    renderApp('/verify-email#token=tok123');
    await screen.findByRole('heading', { name: 'Email confirmed' });
    expect(urlAtRequest).not.toContain('tok123');
    expect(window.location.hash).toBe('');
  });

  it('shows a failure for a bad or missing token', async () => {
    mockApi({
      ...base,
      'POST /auth/verify-email': {
        status: 400,
        body: { error: { code: 'TOKEN_INVALID_OR_EXPIRED' } },
      },
    });
    renderApp('/verify-email#token=bad');
    await screen.findByRole('heading', { name: 'This link does not work' });
  });

  it('forgot-password shows the same neutral message for any email', async () => {
    mockApi({ ...base, 'POST /auth/forgot-password': { status: 202 } });
    renderApp('/forgot-password');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email address'), 'nobody@example.org');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('status')).toHaveTextContent('If an account uses this address');
  });

  it('reset-password sends the token from the fragment with the new password', async () => {
    const { calls } = mockApi({
      ...base,
      'POST /auth/reset-password': { body: { status: 'password_reset' } },
    });
    renderApp('/reset-password#token=reset-tok');
    const user = userEvent.setup();
    await user.type(
      await screen.findByLabelText('New password', { exact: false }),
      'Another-Horse-7!',
    );
    await user.click(screen.getByRole('button', { name: 'Set new password' }));
    await screen.findByText(/Your password has changed/);
    expect(calls.find((c) => c.path === '/auth/reset-password').body).toEqual({
      token: 'reset-tok',
      newPassword: 'Another-Horse-7!',
    });
  });
});

describe('route guards', () => {
  it('a signed-out visitor to a protected page lands on login', async () => {
    mockApi(base);
    renderApp('/profile');
    await screen.findByRole('heading', { name: 'Welcome back' });
  });

  it('a wrong role sees "not available" (the server still decides)', async () => {
    mockApi({
      ...base,
      'POST /auth/refresh': { body: { accessToken: 't', user: userFixture({ role: 'donor' }) } },
      'GET /users/me': { body: { profile: userFixture() } },
    });
    renderApp('/admin/settings');
    await screen.findByRole('heading', { name: 'Not available for your account' });
  });

  it('an unverified user sees the confirm-email banner and can resend', async () => {
    const { calls } = mockApi({
      ...base,
      'POST /auth/refresh': {
        body: { accessToken: 't', user: userFixture({ isEmailVerified: false }) },
      },
      'GET /users/me': { body: { profile: userFixture({ isEmailVerified: false }) } },
      'GET /organizations/me': { body: { organization: null } },
      'POST /auth/resend-verification': { status: 202, body: { status: 'verification_sent' } },
    });
    const { container } = renderApp('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Send the link again' }));
    await screen.findByText('Link sent if your email is unconfirmed.');
    expect(calls.find((c) => c.path === '/auth/resend-verification').body).toEqual({
      email: 'asha@example.org',
    });
    expect(await axeViolations(container)).toEqual([]);
  });

  it('a suspended account at start-up shows the reason on the login page', async () => {
    mockApi({
      ...base,
      'POST /auth/refresh': { status: 403, body: { error: { code: 'ACCOUNT_SUSPENDED' } } },
    });
    renderApp('/');
    await screen.findByText('This account is suspended.');
    expect(useAuthStore.getState().status).toBe('signedOut');
  });
});

describe('sessions', () => {
  it('revoking this device signs out; revoking another refreshes the list', async () => {
    let list = [
      {
        id: 'a',
        current: true,
        userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120',
        lastUsedAt: '2026-12-20T10:00:00Z',
        createdAt: '2026-12-19T10:00:00Z',
        persistent: true,
      },
      {
        id: 'b',
        current: false,
        userAgent: 'Mozilla/5.0 (Linux; Android 14) Firefox/120',
        lastUsedAt: '2026-12-18T10:00:00Z',
        createdAt: '2026-12-17T10:00:00Z',
        persistent: false,
      },
    ];
    const { calls } = mockApi({
      ...base,
      'POST /auth/refresh': { body: { accessToken: 't', user: userFixture() } },
      'GET /users/me': { body: { profile: userFixture() } },
      'GET /auth/sessions': () => ({ body: { sessions: list } }),
      'DELETE /auth/sessions/:id': (body, call) => {
        list = list.filter((s) => !call.path.endsWith(`/${s.id}`));
        return { status: 204 };
      },
    });
    const { container } = renderApp('/sessions');
    await screen.findByText('Firefox · Android');
    expect(await axeViolations(container)).toEqual([]);
    const user = userEvent.setup();
    const buttons = screen.getAllByRole('button', { name: 'Sign out this device' });
    await user.click(buttons[1]);
    await waitFor(() => expect(screen.queryByText('Firefox · Android')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Sign out this device' }));
    await screen.findByRole('heading', { name: 'Welcome back' });
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
      '/auth/sessions/b',
      '/auth/sessions/a',
    ]);
  });
});

describe('re-authentication (PHASE-1 §10)', () => {
  it('keeps unsaved form input while asking for the password again', async () => {
    let refreshCount = 0;
    mockApi({
      ...base,
      'POST /auth/refresh': () => {
        refreshCount += 1;
        return refreshCount === 1
          ? { body: { accessToken: 'old', user: userFixture() } }
          : { status: 401, body: { error: { code: 'AUTH_REAUTH_REQUIRED' } } };
      },
      'GET /users/me': {
        body: {
          profile: {
            ...userFixture(),
            location: null,
            organizationId: null,
            vehicleCapacityKg: null,
          },
        },
      },
      'PATCH /users/me': { status: 401, body: { error: { code: 'AUTH_REQUIRED' } } },
      'POST /auth/login': { body: { accessToken: 'new', user: userFixture() } },
    });
    HTMLDialogElement.prototype.showModal ??= vi.fn(function showModal() {
      this.open = true;
    });
    renderApp('/profile');
    const user = userEvent.setup();
    const name = await screen.findByLabelText('Full name');
    await user.clear(name);
    await user.type(name, 'Unsaved Name');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Confirm it is you' });
    expect(screen.getByLabelText('Full name')).toHaveValue('Unsaved Name');
    await user.type(screen.getByLabelText('Password'), 'Correct-Horse-9!');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(useAuthStore.getState().status).toBe('signedIn'));
    expect(screen.getByLabelText('Full name')).toHaveValue('Unsaved Name');
  });
});

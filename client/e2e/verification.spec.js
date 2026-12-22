import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { E2E } from './constants.mjs';

/*
 * Critical Phase 2/3 journeys in a real browser against the real API (ADR-0014):
 * registration and email confirmation, sign-in, protected routes, a profile update that
 * survives a reload (cookie refresh), an NGO's organisation with a document, admin review,
 * and the owner seeing the decision. Each test builds on the previous one (serial mode).
 */
test.describe.configure({ mode: 'serial' });

const axePath = createRequire(import.meta.url).resolve('axe-core');
const ngo = {
  name: 'Seva Kitchen Trust',
  email: `ngo-${Date.now()}@e2e.annmitra.test`,
  phone: '+91 98111 22333',
  password: 'Seva-Kitchen-Pass-4!',
};
// A minimal valid PDF (magic bytes are what the server checks).
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

/** Run axe-core in the page, colour contrast included (jsdom cannot check it). */
async function expectAccessible(page) {
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run(document, { resultTypes: ['violations'] });
    return result.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    );
  });
  expect(violations).toEqual([]);
}

async function outbox() {
  const response = await fetch(`http://localhost:${E2E.outboxPort}`);
  return response.json();
}

async function signIn(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Wait for the sign-in to finish: a `page.goto` straight after the click can abort the login
  // request and leave the test signed out (seen on a slow, memory-starved machine).
  // Sign-in hashes the password; on a loaded machine this exceeded the 5 s default (2026-12-22).
  await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 15_000 });
}

async function signOut(page) {
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
}

test('a signed-out visitor to a protected page is sent to sign in, and the page is accessible', async ({
  page,
}) => {
  await page.goto('/organization');
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome back' })).toBeVisible();
  await expectAccessible(page);
  // The SPA shell is served for deep links, but /api is never answered by the shell.
  const api = await page.request.get('/api/v1/users/me');
  expect(api.status()).toBe(401);
});

test('an NGO registers and confirms the email from the real link', async ({ page }) => {
  await page.goto('/register');
  await page.getByRole('radio', { name: /NGO/ }).check();
  await page.getByLabel('Full name').fill(ngo.name);
  await page.getByLabel('Email address').fill(ngo.email);
  await page.getByLabel('Mobile number', { exact: false }).fill(ngo.phone);
  await page.getByLabel('Password', { exact: false }).fill(ngo.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  let link;
  await expect
    .poll(async () => {
      const mail = (await outbox()).find((m) => m.to === ngo.email);
      link = mail?.text.match(/https?:\/\/\S+#token=\S+/)?.[0];
      return Boolean(link);
    })
    .toBe(true);
  expect(link.startsWith(`${E2E.clientOrigin}/verify-email#token=`)).toBe(true);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Email confirmed' })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
});

test('the NGO signs in, updates the profile, and stays signed in across a reload', async ({
  page,
}) => {
  await signIn(page, ngo.email, ngo.password);
  await expect(page.getByRole('heading', { level: 1, name: `Hello, ${ngo.name}` })).toBeVisible();
  await expectAccessible(page);
  // The access token lives in memory only.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toMatch(/eyJ/);

  await page.getByRole('link', { name: 'Profile' }).first().click();
  const name = page.getByLabel('Full name');
  await name.fill('Seva Kitchen Coordinator');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Full name')).toHaveValue('Seva Kitchen Coordinator');
  // Admin pages are not offered, and opening one directly shows "not available".
  await page.goto('/admin/verifications');
  await expect(page.getByRole('heading', { name: 'Not available for your account' })).toBeVisible();
});

test('the NGO creates its organisation, uploads its certificate and submits it', async ({
  page,
}) => {
  await signIn(page, ngo.email, ngo.password);
  await page.getByRole('link', { name: 'Organisation' }).first().click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Add your organisation' }),
  ).toBeVisible();
  await page.getByLabel('Organisation name').fill('Seva Kitchen Trust');
  await page.getByLabel('Registration number', { exact: true }).fill('PB/2020/0099');
  await page.getByLabel('Address line 1').fill('Near Gurdwara, Main Road');
  await page.getByLabel('City or town').fill('Landran');
  await page.getByLabel('State', { exact: true }).fill('Punjab');
  await page.getByLabel('PIN code').fill('140307');
  await page.getByLabel('Latitude').fill('30.6890');
  await page.getByLabel('Longitude').fill('76.6640');
  await page.getByLabel('Servings you can receive per day').fill('250');
  await page.getByLabel('People you serve').fill('90');
  await page.getByLabel('Vegetarian', { exact: true }).check();
  await page.getByRole('button', { name: 'Save organisation' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Seva Kitchen Trust' })).toBeVisible();
  await expect(page.getByText('Not submitted').first()).toBeVisible();

  await page
    .getByLabel('File')
    .setInputFiles({ name: 'certificate.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByText(/certificate\.pdf/)).toBeVisible();

  // The owner can download their own document through the API.
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: /Download/ })
    .first()
    .click();
  expect((await download).suggestedFilename()).toBe('certificate.pdf');

  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByText('Under review').first()).toBeVisible();
  await expect(page.getByLabel('Organisation name')).toHaveAttribute('readonly', '');
  await expectAccessible(page);
});

test('the admin reviews the queue and verifies the organisation', async ({ page }) => {
  await signIn(page, E2E.admin.email, E2E.admin.password);
  await page.getByRole('link', { name: 'Verifications' }).first().click();
  await expect(page.getByRole('tab', { name: 'Organisations' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('link', { name: 'Seva Kitchen Trust' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Seva Kitchen Trust' })).toBeVisible();
  await expect(page.getByText(ngo.email)).toBeVisible();
  await expectAccessible(page);

  // A rejection needs a reason (checked by the shared schema before any request).
  await page.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByText('Give a reason the owner can act on.')).toBeVisible();

  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('Decision saved.')).toBeVisible();
  await expect(page.getByText('Verified').first()).toBeVisible();

  await expect
    .poll(async () =>
      (await outbox()).some((m) => m.to === ngo.email && /verified/i.test(m.subject)),
    )
    .toBe(true);
  await signOut(page);
});

test('the owner sees the organisation as verified', async ({ page }) => {
  await signIn(page, ngo.email, ngo.password);
  await page.getByRole('link', { name: 'Organisation' }).first().click();
  await expect(page.getByText('Verified').first()).toBeVisible();
  await expect(page.getByLabel('Organisation name')).not.toHaveAttribute('readonly', '');
});

test('admin settings save through the API and validate with the shared schema', async ({
  page,
}) => {
  await signIn(page, E2E.admin.email, E2E.admin.password);
  await page.goto('/admin/settings');
  const form = page.getByRole('form', { name: 'NGO and partner offer timeout (minutes)' });
  await form.getByLabel('NGO and partner offer timeout (minutes)').fill('8');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form.getByText('Setting saved.')).toBeVisible();
  await page.reload();
  await expect(
    page
      .getByRole('form', { name: 'NGO and partner offer timeout (minutes)' })
      .getByLabel('NGO and partner offer timeout (minutes)'),
  ).toHaveValue('8');
  await expectAccessible(page);
});

import { expect, test } from '@playwright/test';
import { E2E } from './constants.mjs';

/*
 * Phase 4 in its closed state, in a real browser against the real API (PHASE-4-PLAN §12 batch 8):
 * the admin rule page saves a rule inactive and never activates it; a donor can open Post food
 * but cannot send it; My listings shows the API's (empty) list. No rule is activated, no
 * submit path exists, and the test asserts that no donation write request is made.
 * The rule is test data in the in-memory database: its citation is marked non-binding, so it
 * cannot be activated at all.
 */
test.describe.configure({ mode: 'serial' });

const donor = {
  name: 'Asha Home Kitchen',
  email: `donor-${Date.now()}@e2e.annmitra.test`,
  phone: '+91 98222 33444',
  password: 'Asha-Kitchen-Pass-4!',
};

async function signIn(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 15_000 });
}

/** Every request the page makes to the donation API, for asserting none was a write. */
function recordDonationRequests(page) {
  const seen = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/donations')) {
      seen.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });
  return seen;
}

test('the admin opens the rule page and saves a rule that stays inactive', async ({ page }) => {
  await signIn(page, E2E.admin.email, E2E.admin.password);
  await page.getByRole('link', { name: 'Food-safety rules' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Food-safety rules' })).toBeVisible();

  await page.getByRole('button', { name: 'New rule' }).click();
  await page.getByLabel('Food', { exact: true }).selectOption('packaged_sealed');
  await page.getByLabel('Storage', { exact: true }).selectOption('room_temperature');
  await page.getByLabel('Basis', { exact: true }).selectOption('label_use_by_date');
  await page
    .getByLabel('Source', { exact: true })
    .fill('E2E fixture source (not a real regulation)');
  await page.getByLabel('Exact provision', { exact: true }).fill('E2E fixture provision 1.1');
  await page.getByLabel('Published on', { exact: true }).fill('2026-01-01');
  await page
    .getByLabel('Official URL (https)', { exact: true })
    .fill('https://example.test/e2e-fixture');
  await page
    .getByLabel('Rationale', { exact: true })
    .fill('End-to-end test data: checks that rules save inactive.');
  await page.getByRole('button', { name: 'Save inactive rule' }).click();

  await expect(
    page.getByRole('status').filter({ hasText: 'Saved as an inactive rule.' }),
  ).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'v1' });
  await expect(row).toContainText('Inactive');
  await expect(row).toContainText('No — cannot be activated');
  await expect(row).not.toContainText(/Active \(|^Active/);

  // Saving did not activate anything: the donor's Post food stays closed (next tests).
});

test('a donor registers and confirms the email', async ({ page }) => {
  await page.goto('/register');
  await page.getByRole('radio', { name: /Donor/ }).check();
  await page.getByLabel('Full name').fill(donor.name);
  await page.getByLabel('Email address').fill(donor.email);
  await page.getByLabel('Mobile number', { exact: false }).fill(donor.phone);
  await page.getByLabel('Password', { exact: false }).fill(donor.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  let link;
  await expect
    .poll(async () => {
      const mail = (await (await fetch(`http://localhost:${E2E.outboxPort}`)).json()).find(
        (m) => m.to === donor.email,
      );
      link = mail?.text.match(/https?:\/\/\S+#token=\S+/)?.[0];
      return Boolean(link);
    })
    .toBe(true);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Email confirmed' })).toBeVisible();
});

test('the donor opens Post food: the form renders, but Post is disabled and nothing is sent', async ({
  page,
}) => {
  const donationRequests = recordDonationRequests(page);
  await signIn(page, donor.email, donor.password);
  await page.getByRole('link', { name: 'Post food' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Post surplus food' })).toBeVisible();

  // The inactive rule does not open posting.
  await expect(
    page.getByText(
      'Posting is not available yet: no food and storage combination has an active rule.',
    ),
  ).toBeVisible();
  const post = page.getByRole('button', { name: 'Post listing' });
  await expect(post).toBeDisabled();

  // Filling fields and pressing Enter in one does not send the form either.
  // Voice input (D8): offered only where this browser has Web Speech, never started by itself.
  const speech = await page.evaluate(
    () => 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window,
  );
  await expect(page.getByRole('button', { name: /^Speak into / })).toHaveCount(speech ? 3 : 0);
  await expect(
    page.getByText(
      speech
        ? 'Voice input uses your browser’s speech recognition.'
        : 'Voice input is not available in this browser.',
      { exact: false },
    ),
  ).toBeVisible();
  await expect(page.getByText('Listening… speak now.')).toHaveCount(0);

  const name = page.getByRole('textbox', { name: 'What is it?' });
  await name.fill('Sealed biscuits');
  await name.press('Enter');
  await post.dispatchEvent('click');
  // Even a submit forced past the disabled button reaches no request: the form has no sender.
  await page.locator('form').evaluate((form) => form.requestSubmit());
  // Let any request the submit could have started be sent before checking.
  await page.waitForLoadState('networkidle');
  await expect(post).toBeDisabled();

  expect(donationRequests.filter((r) => r.startsWith('POST'))).toEqual([]);
});

test('My listings shows the empty list from the API, and navigation still works', async ({
  page,
}) => {
  const donationRequests = recordDonationRequests(page);
  await signIn(page, donor.email, donor.password);
  const listed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/v1/donations/mine' && r.status() === 200,
  );
  await page.getByRole('link', { name: 'My listings' }).first().click();
  await listed;
  await expect(page.getByRole('heading', { level: 1, name: 'My listings' })).toBeVisible();
  await expect(page.getByText('You have no listings yet.')).toBeVisible();

  await page.getByRole('link', { name: 'Post food' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Post surplus food' })).toBeVisible();
  // Admin pages are not offered to a donor.
  await expect(page.getByRole('link', { name: 'Food-safety rules' })).toHaveCount(0);
  await page.goto('/admin/food-safety-rules');
  await expect(page.getByRole('heading', { name: 'Not available for your account' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Food-safety rules' })).toHaveCount(0);

  expect(donationRequests.filter((r) => !r.startsWith('GET'))).toEqual([]);
});

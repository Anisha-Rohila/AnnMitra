import { expect, test } from '@playwright/test';
import { E2E } from './constants.mjs';

/*
 * Phase 5 in its closed state, in a real browser against the real API (ADR-0016). Test data
 * comes from the stack's fixture (phase5Fixture.mjs): no food-safety rule exists or is active,
 * and no listing is posted. So the API's own safety re-check at accept and relist **fails
 * closed** (422), which these tests assert; the passing paths are covered by the server
 * integration tests. Nothing schedules the allocator; the fixture inserts offers directly.
 */
test.describe.configure({ mode: 'serial' });

let data;

async function signIn(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 15_000 });
}

/** Record every write to the donation API: there must be none from these pages. */
function recordDonationWrites(page) {
  const seen = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/v1/donations') && request.method() !== 'GET') {
      seen.push(`${request.method()} ${pathname}`);
    }
  });
  return seen;
}

test.beforeAll(async () => {
  const response = await fetch(`http://localhost:${E2E.fixturePort}`, { method: 'POST' });
  expect(response.ok).toBe(true);
  data = await response.json();
});

test('an NGO sees only its own offers, without scores', async ({ page }) => {
  const writes = recordDonationWrites(page);
  await signIn(page, data.ngoA, data.password);
  await page.getByRole('link', { name: 'Offers' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Offers' })).toBeVisible();
  await expect(page.getByText('E2E Rice for A')).toBeVisible();
  await expect(page.getByText('E2E Bread for A')).toBeVisible();
  await expect(page.getByText('E2E Dal for B only')).toHaveCount(0);
  await expect(page.getByText(/score/i)).toHaveCount(0);
  // Another NGO's offer is 404 through the API, as for an unknown id.
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' });
    return (await res.json()).accessToken;
  });
  const foreign = await page.request.get(`/api/v1/offers/${data.offerB}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(foreign.status()).toBe(404);
  expect(writes).toEqual([]);
});

test('decline needs a note for a quality concern, then succeeds', async ({ page }) => {
  await signIn(page, data.ngoA, data.password);
  await page.goto('/offers');
  const card = page.getByRole('listitem').filter({ hasText: 'E2E Bread for A' });
  await card.getByRole('button', { name: 'Decline' }).click();
  await card.getByLabel('Reason').selectOption('quality_concern');
  await card.getByRole('button', { name: 'Decline offer' }).click();
  await expect(card.getByText('Add a note for this reason.')).toBeVisible();
  await card.getByLabel('Note (required)').fill('Packaging looked damaged');
  const response = page.waitForResponse((r) => r.url().includes('/decline'));
  await card.getByRole('button', { name: 'Decline offer' }).click();
  expect((await response).status()).toBe(200);
  await expect(card.getByText('Declined')).toBeVisible();
});

test('accept fails closed with no active rule: the food is paused for review (422)', async ({
  page,
}) => {
  await signIn(page, data.ngoA, data.password);
  await page.goto('/offers');
  const card = page.getByRole('listitem').filter({ hasText: 'E2E Rice for A' });
  const response = page.waitForResponse((r) => r.url().includes('/accept'));
  await card.getByRole('button', { name: 'Accept' }).click();
  expect((await response).status()).toBe(422);
  await expect(card.getByText(/did not pass a safety re-check/)).toBeVisible();
  await expect(card.getByText('Closed for a safety review')).toBeVisible();
});

test('non-admins cannot open allocation management', async ({ page }) => {
  await signIn(page, data.ngoB, data.password);
  await expect(page.getByRole('link', { name: 'Allocation' })).toHaveCount(0);
  await page.goto('/admin/allocation');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Not available for your account' }),
  ).toBeVisible();
});

test('the admin sees allocation; relist fails closed; unallocated is view only', async ({
  page,
}) => {
  const writes = recordDonationWrites(page);
  await signIn(page, E2E.admin.email, E2E.admin.password);
  await page.getByRole('link', { name: 'Allocation' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Allocation' })).toBeVisible();
  const review = page.getByRole('listitem').filter({ hasText: 'E2E Review item' });
  await expect(review).toBeVisible();
  const response = page.waitForResponse((r) => r.url().includes('/relist'));
  await review.getByRole('button', { name: 'Relist' }).click();
  expect((await response).status()).toBe(422);

  await page.getByLabel('Status').selectOption('unallocated');
  const unallocated = page.getByRole('listitem').filter({ hasText: 'E2E Unallocated item' });
  await expect(unallocated).toBeVisible();
  await expect(unallocated.getByRole('button')).toHaveCount(0);
  // Only the relist write was made; never a donation write.
  expect(writes.filter((w) => !w.includes('/relist'))).toEqual([]);
});

test('the offers page polls the API every 15 seconds (decision 7)', async ({ page }) => {
  test.setTimeout(45_000);
  await signIn(page, data.ngoA, data.password);
  const polls = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/offers/mine') polls.push(Date.now());
  });
  await page.goto('/offers');
  await expect.poll(() => polls.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  const gap = polls[1] - polls[0];
  expect(gap).toBeGreaterThanOrEqual(14_000);
  expect(gap).toBeLessThan(20_000);
});

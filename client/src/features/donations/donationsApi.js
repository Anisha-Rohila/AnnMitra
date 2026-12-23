import { apiRequest } from '../../lib/api.js';

/*
 * Donation API (PHASE-4 §6). The routes exist only once integration patch 2 is applied; no page
 * uses this module until then.
 *
 * Duplicate-submission protection: `newSubmission()` makes one `Idempotency-Key` per listing the
 * donor is creating. Every retry of that listing (a network error, a timeout, a second click)
 * must reuse the same key, so the server returns the first listing instead of creating another.
 * A key is reused with different data only by mistake: the server refuses it with 409
 * `IDEMPOTENCY_KEY_REUSED`, and the form must then start a new submission.
 */

/** A fresh key for one listing: a UUID, which fits the server's 8–64 `[A-Za-z0-9_-]` rule. */
export function newSubmissionKey() {
  return crypto.randomUUID();
}

/**
 * Post a listing as multipart: `data` as JSON plus 1–4 photo files.
 * @param {{ data: object, photos: File[], key: string }} submission
 * @returns {Promise<{ donation: object, serverTime: string, replayed: boolean }>}
 */
export async function createDonation({ data, photos, key }) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) {
    throw new TypeError('createDonation needs the submission key from newSubmissionKey()');
  }
  const form = new FormData();
  form.append('data', JSON.stringify(data));
  for (const photo of photos) form.append('photos', photo);
  return apiRequest('/donations', { method: 'POST', form, headers: { 'Idempotency-Key': key } });
}

/**
 * The caller's listings, newest first, with `receivedAt`: the device time when this response
 * arrived. With `serverTime` it gives the countdown's clock offset, so it is kept with the
 * response (and in the query cache) rather than taken later when a card is shown.
 * @param {{ page?: number, status?: string }} [query]
 */
export async function fetchMyDonations({ page, status } = {}) {
  const params = new URLSearchParams();
  if (page && page > 1) params.set('page', String(page));
  if (status) params.set('status', status);
  const query = params.toString();
  const body = await apiRequest(`/donations/mine${query ? `?${query}` : ''}`);
  return { ...body, receivedAt: Date.now() };
}

/** Cancel a listed donation. @returns {Promise<{ donation: object }>} */
export async function cancelDonation(id, reason) {
  return apiRequest(`/donations/${encodeURIComponent(String(id))}/cancel`, {
    method: 'POST',
    body: reason ? { reason } : {},
  });
}

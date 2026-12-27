import { apiRequest } from '../../lib/api.js';

/*
 * Phase 5 offer API (ADR-0016). Polled every 15 seconds (decision 7); notifications carry ids
 * only and details come from these authorised REST reads (decision 8).
 */

const id = (value) => encodeURIComponent(String(value));

/** The caller's offers, newest first (NGO). No scores or rankings (decision 18, P9). */
export async function fetchMyOffers() {
  return apiRequest('/offers/mine');
}

export async function acceptOffer(offerId) {
  return apiRequest(`/offers/${id(offerId)}/accept`, { method: 'POST', body: {} });
}

/** @param {{ reason: string, note?: string }} body */
export async function declineOffer(offerId, body) {
  return apiRequest(`/offers/${id(offerId)}/decline`, { method: 'POST', body });
}

export async function fetchNotifications() {
  return apiRequest('/notifications');
}

/** Admin: donations in one allocation status (view only for `unallocated`, decision 23). */
export async function fetchAllocationDonations(status) {
  return apiRequest(`/admin/allocation/donations?status=${encodeURIComponent(status)}`);
}

/** Admin: one donation with every offer, score and factor (admins only). */
export async function fetchAllocationDetail(donationId) {
  return apiRequest(`/admin/allocation/donations/${id(donationId)}`);
}

export async function fetchQualityConcerns() {
  return apiRequest('/admin/allocation/quality-concerns');
}

/** Admin relist from review (decisions 12–13). */
export async function relistDonation(donationId, note) {
  return apiRequest(`/admin/donations/${id(donationId)}/relist`, {
    method: 'POST',
    body: note ? { note } : {},
  });
}

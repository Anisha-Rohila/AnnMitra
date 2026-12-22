/*
 * Profile, address and location rules shared by the client forms and the server (PHASE-3 §4).
 */

/** Longest free-text line (address lines, organisation name). */
export const TEXT_MAX_LENGTH = 200;

/** Longest rejection reason an admin may give. */
export const REASON_MAX_LENGTH = 500;

/** Indian PIN code: six digits, not starting with 0. */
export const INDIAN_POSTAL_CODE = /^[1-9]\d{5}$/;

/**
 * Accepted coordinates: a box around India (the pilot country, REQUIREMENTS §9). It catches
 * swapped latitude and longitude and points far outside the service area.
 * @readonly
 */
export const INDIA_BOUNDS = Object.freeze({ minLat: 6, maxLat: 38, minLng: 68, maxLng: 98 });

/** Volunteer vehicle capacity (kg), a whole number. */
export const VEHICLE_CAPACITY_MAX_KG = 500;

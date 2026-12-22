import mongoose from 'mongoose';
import { Donation } from './donation.model.js';

/*
 * Orphaned donation photos (PHASE-4-PLAN §22.4, §23): photos stored before a create failed and
 * whose cleanup also failed (`donation_photo_cleanup_failed`). **Report only:** this never
 * deletes. Deleting needs a listing of stored keys (a storage interface change, owner approval)
 * and an operator decision; the report gives the exact keys to review.
 *
 * Photos are stored before the donation commits, so a key with no donation may belong to a
 * create still in progress. Keys younger than `minAgeMs` are reported as `tooRecent`, never as
 * orphans.
 */

/** Photo keys the storage layer creates: 48 hex characters and an image extension. */
const PHOTO_KEY_PATTERN = /^[a-f0-9]{48}\.(jpg|png)$/;
const BATCH = 500;
export const ORPHAN_MIN_AGE_MS = 60 * 60 * 1000;

/**
 * @param {Array<{ key: unknown, storedAt?: Date }>} entries stored keys, e.g. from a storage
 *   listing or the development upload folder
 * @param {{ now?: Date, minAgeMs?: number }} [options]
 * @returns {Promise<{ orphans: string[], referenced: number, tooRecent: string[], invalid: number }>}
 */
export async function findOrphanPhotos(
  entries,
  { now = new Date(), minAgeMs = ORPHAN_MIN_AGE_MS } = {},
) {
  if (!Array.isArray(entries)) throw new TypeError('entries must be an array');
  if (!(now instanceof Date) || Number.isNaN(now.getTime()))
    throw new TypeError('now must be a Date');
  if (!Number.isInteger(minAgeMs) || minAgeMs < 0) throw new TypeError('minAgeMs must be ≥ 0');

  const report = { orphans: [], referenced: 0, tooRecent: [], invalid: 0 };
  const candidates = new Map();
  for (const entry of entries) {
    const key = entry?.key;
    if (typeof key !== 'string' || !PHOTO_KEY_PATTERN.test(key)) {
      report.invalid += 1; // never echoed: it may be anything
      continue;
    }
    // A key listed twice keeps its youngest (or unknown) age, so a duplicate can never make a
    // recent key look old.
    const storedAt = entry.storedAt instanceof Date ? entry.storedAt : undefined;
    if (candidates.has(key)) {
      const seen = candidates.get(key);
      if (seen === undefined || storedAt === undefined) candidates.set(key, undefined);
      else if (storedAt > seen) candidates.set(key, storedAt);
    } else {
      candidates.set(key, storedAt);
    }
  }

  const keys = [...candidates.keys()];
  const referenced = new Set();
  for (let i = 0; i < keys.length; i += BATCH) {
    const batch = keys.slice(i, i + BATCH);
    const docs = await Donation.find(
      { 'photos.storageKey': mongoose.trusted({ $in: batch }) },
      { 'photos.storageKey': 1 },
    ).lean();
    for (const doc of docs) for (const photo of doc.photos) referenced.add(photo.storageKey);
  }

  for (const key of keys) {
    if (referenced.has(key)) {
      report.referenced += 1;
      continue;
    }
    const storedAt = candidates.get(key);
    const age = storedAt instanceof Date ? now.getTime() - storedAt.getTime() : Number.NaN;
    if (!(age >= minAgeMs)) report.tooRecent.push(key);
    else report.orphans.push(key);
  }
  return report;
}

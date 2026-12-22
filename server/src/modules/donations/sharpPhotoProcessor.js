import sharp from 'sharp';
import { configureSharp, createPhotoProcessor } from './photoProcessor.js';

/*
 * Production composition of the photo processor with the real `sharp` dependency (approval D,
 * 2026-12-22; PHASE-4-PLAN §33). `photoProcessor.js` stays dependency-free and is unit-tested
 * with fakes; this module is the only place that imports `sharp`.
 *
 * Not called by `server.js` yet: the donation routes are not mounted until patch 2 and Q12 are
 * approved, and `server.js` then passes `donations: { processPhoto: createSharpPhotoProcessor(),
 * ... }` to `createApp` (§20.3).
 */

/** `sharp` instances already configured: its settings are process-wide, so set them once. */
const configured = new WeakSet();

/**
 * @param {{ sharpImpl?: Function }} [options] the `sharp` export; a fake only in tests
 * @returns {ReturnType<typeof createPhotoProcessor>}
 */
export function createSharpPhotoProcessor({ sharpImpl = sharp } = {}) {
  if (!configured.has(sharpImpl)) {
    configureSharp(sharpImpl);
    configured.add(sharpImpl);
  }
  return createPhotoProcessor({ sharp: sharpImpl });
}

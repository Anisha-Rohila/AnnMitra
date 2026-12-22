import { PHOTO_LIMITS, PHOTO_TYPES, inspectPhoto } from './photoValidation.js';

/*
 * Donation photo processing (batch 3, PHASE-4-PLAN §15.1). `sharp` is injected, so this module
 * has no dependency and is unit-tested with a fake; `sharpPhotoProcessor.js` composes it with the
 * real `sharp@0.35.6` (a server dependency since approval D, §33), and the real behaviour is
 * tested in `photoProcessor.sharp.test.js`. Not yet used by a mounted route (patch 2 pending).
 *
 * The output is never trusted blindly: it must be a JPEG that passes `inspectPhoto` again, within
 * `PROCESSED_LIMITS`, and must carry no metadata segment (EXIF/GPS, XMP, IPTC, comments). If any
 * check fails the photo is refused, so a decoder bug or misconfiguration cannot leak location data.
 */

/** Output bounds. @readonly */
export const PROCESSED_LIMITS = Object.freeze({
  maxSide: 2048,
  quality: 82,
  timeoutSeconds: 10,
});

/** Process-wide `sharp` settings: no cache (memory), one thread per image (CPU fairness). */
export function configureSharp(sharp) {
  sharp.cache(false);
  sharp.concurrency(1);
}

// JPEG markers that carry metadata: APP1 (EXIF, XMP) to APP15, and COM. APP0 (JFIF) holds only
// density and is allowed. Removing metadata is the processor's job; this is the check.
const METADATA_MARKERS = new Set([
  0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xeb, 0xec, 0xed, 0xee, 0xef, 0xfe,
]);

/**
 * The metadata markers found before the image data (start of scan), e.g. `[0xe1]` for EXIF.
 * A malformed segment length counts as metadata (refused), never as "clean".
 * @param {Buffer} buffer a JPEG
 * @returns {number[]}
 */
export function jpegMetadataMarkers(buffer) {
  const found = [];
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return [...found, -1];
    const marker = buffer[offset + 1];
    if (marker === 0xda || marker === 0xd9) return found; // start of scan / end of image
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > buffer.length) return [...found, -1];
    if (METADATA_MARKERS.has(marker)) found.push(marker);
    offset += 2 + length;
  }
  return [...found, -1];
}

export class PhotoProcessingError extends Error {
  /** @param {string} reason a fixed code, never input-derived text */
  constructor(reason) {
    super(`Photo processing refused: ${reason}`);
    this.name = 'PhotoProcessingError';
    this.reason = reason;
  }
}

/**
 * @param {{ sharp: Function }} deps the `sharp` default export (or a test fake)
 * @returns {(photo: { buffer: Buffer, mimeType: string, width: number, height: number }) =>
 *   Promise<{ buffer: Buffer, mimeType: 'image/jpeg', extension: 'jpg', width: number, height: number }>}
 */
export function createPhotoProcessor({ sharp }) {
  if (typeof sharp !== 'function') throw new TypeError('sharp is required');

  return async function processPhoto({ buffer }) {
    // The caller has already run `inspectPhoto`; run it again so this function is safe alone.
    if (!inspectPhoto(buffer).ok) throw new PhotoProcessingError('input_invalid');

    const { data, info } = await sharp(buffer, {
      limitInputPixels: PHOTO_LIMITS.maxPixels,
      // 'warning', not 'error': with 'error', real sharp 0.35.6 accepted a JPEG whose scan data
      // was cut short but closed with an end marker ("premature end of data segment" is only a
      // warning) and stored a partly blank picture (PHASE-4-PLAN §32).
      failOn: 'warning',
      pages: 1,
      sequentialRead: true,
    })
      .timeout({ seconds: PROCESSED_LIMITS.timeoutSeconds })
      .rotate() // apply EXIF orientation, then the orientation tag is dropped with the rest
      .resize({
        width: PROCESSED_LIMITS.maxSide,
        height: PROCESSED_LIMITS.maxSide,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .toColourspace('srgb')
      .jpeg({ quality: PROCESSED_LIMITS.quality })
      // No `withMetadata()` / `keepMetadata()`: sharp strips metadata by default.
      .toBuffer({ resolveWithObject: true });

    if (!Buffer.isBuffer(data)) throw new PhotoProcessingError('output_invalid');
    const out = inspectPhoto(data);
    if (!out.ok || out.mimeType !== PHOTO_TYPES.JPEG) {
      throw new PhotoProcessingError('output_invalid');
    }
    if (out.width > PROCESSED_LIMITS.maxSide || out.height > PROCESSED_LIMITS.maxSide) {
      throw new PhotoProcessingError('output_too_large');
    }
    if (info && (info.width !== out.width || info.height !== out.height)) {
      throw new PhotoProcessingError('output_mismatch');
    }
    if (jpegMetadataMarkers(data).length > 0) throw new PhotoProcessingError('metadata_present');

    return {
      buffer: data,
      mimeType: PHOTO_TYPES.JPEG,
      extension: 'jpg',
      width: out.width,
      height: out.height,
    };
  };
}

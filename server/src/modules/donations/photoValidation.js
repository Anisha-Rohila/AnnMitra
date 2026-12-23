import { DONATION_PHOTO_LIMITS } from '@annmitra/shared';

/*
 * Donation photo checks that run **before** any image decoder (ADR-0015 D5, PHASE-4-PLAN §7.4).
 *
 * - Type comes from the bytes only; the client's file name and Content-Type are ignored.
 *   JPEG and PNG are allowed. HEIC/HEIF is recognised so it gets its own code. Everything else
 *   (SVG, GIF, WebP, AVIF, TIFF, PDF, HTML, …) is refused before it reaches a decoder.
 * - Width and height are read from the header (PNG IHDR, JPEG SOFn) and checked against the
 *   pixel limit, so a decompression bomb is refused without decoding it.
 *
 * Re-encoding without metadata is done by `photoProcessor.js` with `sharp` (a server dependency
 * since approval D, PHASE-4-PLAN §33). This module does not depend on it and is not used by any
 * mounted route yet. It does not touch the Phase 3 document checks.
 */

export const PHOTO_LIMITS = Object.freeze({
  ...DONATION_PHOTO_LIMITS,
  maxPixels: 40_000_000,
  maxSide: 20_000,
});

export const PHOTO_TYPES = Object.freeze({
  JPEG: 'image/jpeg',
  PNG: 'image/png',
});

/** Refusal codes (PHASE-4 §6). */
export const PHOTO_ERROR_CODES = Object.freeze({
  FILE_TYPE_NOT_ALLOWED: 'FILE_TYPE_NOT_ALLOWED',
  PHOTO_HEIC_NOT_SUPPORTED: 'PHOTO_HEIC_NOT_SUPPORTED',
  IMAGE_INVALID: 'IMAGE_INVALID',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  PHOTOS_REQUIRED: 'PHOTOS_REQUIRED',
  PHOTO_LIMIT: 'PHOTO_LIMIT',
});

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

const startsWith = (buffer, bytes) =>
  buffer.length >= bytes.length && bytes.every((b, i) => buffer[i] === b);

/**
 * The photo's type from its bytes.
 * @param {Buffer} buffer
 * @returns {{ mimeType: string } | { code: string }}
 */
export function detectPhotoType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { code: PHOTO_ERROR_CODES.FILE_TYPE_NOT_ALLOWED };
  }
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return { mimeType: PHOTO_TYPES.JPEG };
  if (startsWith(buffer, PNG_SIGNATURE)) return { mimeType: PHOTO_TYPES.PNG };
  // ISO BMFF: size(4) 'ftyp' brand(4). AVIF ('avif', 'avis') is not HEIF here: it is refused
  // as an unsupported type.
  if (buffer.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buffer.toString('latin1', 8, 12);
    if (HEIF_BRANDS.has(brand)) return { code: PHOTO_ERROR_CODES.PHOTO_HEIC_NOT_SUPPORTED };
  }
  return { code: PHOTO_ERROR_CODES.FILE_TYPE_NOT_ALLOWED };
}

/** @param {Buffer} buffer */
function pngDimensions(buffer) {
  // Signature (8) + IHDR length (4) + 'IHDR' (4) + width (4) + height (4).
  if (buffer.length < 24 || buffer.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// SOF markers that carry the frame size; C4 (DHT), C8 (JPG) and CC (DAC) do not.
const JPEG_SOF = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/** @param {Buffer} buffer */
function jpegDimensions(buffer) {
  let offset = 2;
  // Walk marker segments; bounded by the buffer length, so a crafted file cannot loop forever.
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    if (marker === 0xff) {
      offset += 1; // fill byte
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2; // markers without a length
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end, or scan data before a frame
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) return null;
    if (JPEG_SOF.has(marker)) {
      if (offset + 9 > buffer.length) return null;
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * Check one uploaded photo before decoding: size, type and declared dimensions.
 * @param {Buffer} buffer
 * @returns {{ ok: true, mimeType: string, width: number, height: number } | { ok: false, code: string }}
 */
export function inspectPhoto(buffer) {
  if (Buffer.isBuffer(buffer) && buffer.length > PHOTO_LIMITS.maxBytes) {
    return { ok: false, code: PHOTO_ERROR_CODES.FILE_TOO_LARGE };
  }
  const type = detectPhotoType(buffer);
  if ('code' in type) return { ok: false, code: type.code };
  const size = type.mimeType === PHOTO_TYPES.PNG ? pngDimensions(buffer) : jpegDimensions(buffer);
  if (
    !size ||
    !Number.isInteger(size.width) ||
    !Number.isInteger(size.height) ||
    size.width < 1 ||
    size.height < 1 ||
    size.width > PHOTO_LIMITS.maxSide ||
    size.height > PHOTO_LIMITS.maxSide ||
    size.width * size.height > PHOTO_LIMITS.maxPixels
  ) {
    return { ok: false, code: PHOTO_ERROR_CODES.IMAGE_INVALID };
  }
  return { ok: true, mimeType: type.mimeType, ...size };
}

/**
 * Check the number of photos in one request (1–4).
 * @param {number} count
 * @returns {string | null} the refusal code
 */
export function photoCountError(count) {
  if (!Number.isInteger(count) || count < 1) return PHOTO_ERROR_CODES.PHOTOS_REQUIRED;
  if (count > PHOTO_LIMITS.maxFiles) return PHOTO_ERROR_CODES.PHOTO_LIMIT;
  return null;
}

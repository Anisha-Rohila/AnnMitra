import { describe, expect, it } from 'vitest';
import { useByLimit } from '@annmitra/shared';
import {
  canCancelDonation,
  canReadDonation,
  donationToJSON,
  donorEligibility,
  expiryFilter,
  isDueForExpiry,
  USE_BY_CUTOFF,
} from '../../src/modules/donations/donation.domain.js';
import {
  PHOTO_LIMITS,
  detectPhotoType,
  inspectPhoto,
  photoCountError,
} from '../../src/modules/donations/photoValidation.js';

const donor = { role: 'donor', isEmailVerified: true, standing: 'active' };
const verifiedOrg = { verification: { status: 'verified' } };

describe('USE_BY_CUTOFF (ADR-0015 Q12, approved 2026-12-22)', () => {
  it('is start_of_day: refused from 00:00 IST on the Use-by date', () => {
    expect(USE_BY_CUTOFF).toBe('start_of_day');
    expect(useByLimit('2027-01-11', USE_BY_CUTOFF)).toEqual(new Date('2027-01-10T18:30:00Z'));
  });
});

describe('donorEligibility', () => {
  it('an individual donor without an organisation may post', () => {
    expect(donorEligibility(donor)).toBeNull();
  });

  it('a food-business donor with a verified organisation may post', () => {
    expect(donorEligibility({ ...donor, organization: 'org1' }, verifiedOrg)).toBeNull();
  });

  it.each(['unsubmitted', 'pending', 'rejected', undefined])(
    'a food-business donor whose organisation is %s is refused',
    (status) => {
      const org = status ? { verification: { status } } : null;
      expect(donorEligibility({ ...donor, organization: 'org1' }, org)).toEqual({
        status: 403,
        code: 'ORGANIZATION_NOT_VERIFIED',
      });
    },
  );

  it('refuses an unverified email', () => {
    expect(donorEligibility({ ...donor, isEmailVerified: false })?.code).toBe('EMAIL_NOT_VERIFIED');
    expect(donorEligibility({ ...donor, isEmailVerified: 'true' })?.code).toBe(
      'EMAIL_NOT_VERIFIED',
    );
  });

  it('refuses a suspended or unknown standing', () => {
    expect(donorEligibility({ ...donor, standing: 'suspended' })?.code).toBe('ACCOUNT_SUSPENDED');
    expect(donorEligibility({ ...donor, standing: undefined })?.code).toBe('ACCOUNT_SUSPENDED');
  });

  it.each(['ngo', 'volunteer', 'partner', 'admin', undefined])('refuses role %s', (role) => {
    expect(donorEligibility({ ...donor, role })).toEqual({ status: 403, code: 'FORBIDDEN' });
  });

  it('refuses a missing user', () => {
    expect(donorEligibility(null)?.code).toBe('FORBIDDEN');
  });
});

describe('expiry', () => {
  const now = new Date('2027-01-15T10:00:00Z');
  it('is due at safeUntil exactly and after it', () => {
    expect(isDueForExpiry({ status: 'listed', safeUntil: now }, now)).toBe(true);
    expect(isDueForExpiry({ status: 'listed', safeUntil: new Date(now.getTime() - 1) }, now)).toBe(
      true,
    );
    expect(isDueForExpiry({ status: 'listed', safeUntil: new Date(now.getTime() + 1) }, now)).toBe(
      false,
    );
  });

  it.each(['cancelled', 'expired'])('never re-expires a %s donation', (status) => {
    expect(isDueForExpiry({ status, safeUntil: new Date(0) }, now)).toBe(false);
  });

  it('fails safe on malformed input', () => {
    expect(isDueForExpiry(null, now)).toBe(false);
    expect(isDueForExpiry({ status: 'listed', safeUntil: '2020-01-01' }, now)).toBe(false);
  });

  it('builds an idempotent filter that only matches the expirable statuses (ADR-0016 §7)', () => {
    expect(expiryFilter(now)).toEqual({
      status: { $in: ['listed', 'review_required', 'unallocated', 'accepted'] },
      safeUntil: { $lte: now },
    });
  });
});

describe('ownership', () => {
  const donation = { donor: 'u1' };
  it('the donor and admins can read; other donors and roles cannot', () => {
    expect(canReadDonation(donation, { role: 'donor', userId: 'u1' })).toBe(true);
    expect(canReadDonation(donation, { role: 'admin', userId: 'a' })).toBe(true);
    expect(canReadDonation(donation, { role: 'donor', userId: 'u2' })).toBe(false);
    expect(canReadDonation(donation, { role: 'ngo', userId: 'u1' })).toBe(false);
    expect(canReadDonation(null, { role: 'admin' })).toBe(false);
    expect(canReadDonation(donation, undefined)).toBe(false);
  });

  it('only the donor can cancel, not an admin', () => {
    expect(canCancelDonation(donation, { role: 'donor', userId: 'u1' })).toBe(true);
    expect(canCancelDonation(donation, { role: 'admin', userId: 'u1' })).toBe(false);
    expect(canCancelDonation(donation, { role: 'donor', userId: 'u2' })).toBe(false);
  });
});

describe('donationToJSON', () => {
  it('never exposes storage keys, URLs or internal fields', () => {
    const json = donationToJSON({
      _id: 'd1',
      donor: 'u1',
      __v: 3,
      status: 'listed',
      safeUntil: new Date(0),
      photos: [
        {
          _id: 'p1',
          key: 'annmitra/donation-photos/secret',
          url: 'https://cdn/x',
          width: 10,
          height: 20,
        },
      ],
      declaration: { version: 'fixture', acceptedAt: new Date(0), ip: '1.2.3.4' },
    });
    const text = JSON.stringify(json);
    expect(text).not.toContain('secret');
    expect(text).not.toContain('https://cdn');
    expect(text).not.toContain('1.2.3.4');
    expect(json).not.toHaveProperty('__v');
    expect(json.photos).toEqual([{ id: 'p1', width: 10, height: 20 }]);
  });
});

/** Minimal valid headers. */
function png(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function jpeg(width, height, { app1 = false, sof = 0xc0 } = {}) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (app1) {
    const exif = Buffer.from('Exif\0\0GPS-DATA');
    const seg = Buffer.alloc(4);
    seg.writeUInt16BE(0xffe1, 0);
    seg.writeUInt16BE(exif.length + 2, 2);
    parts.push(seg, exif);
  }
  const frame = Buffer.alloc(19);
  frame[0] = 0xff;
  frame[1] = sof;
  frame.writeUInt16BE(17, 2);
  frame[4] = 8;
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  parts.push(frame, Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

const ftyp = (brand) =>
  Buffer.concat([
    Buffer.from([0, 0, 0, 24]),
    Buffer.from(`ftyp${brand}`, 'latin1'),
    Buffer.alloc(12),
  ]);

describe('photo type detection (bytes only)', () => {
  it('accepts JPEG and PNG', () => {
    expect(detectPhotoType(jpeg(10, 10))).toEqual({ mimeType: 'image/jpeg' });
    expect(detectPhotoType(png(10, 10))).toEqual({ mimeType: 'image/png' });
  });

  it.each(['heic', 'heix', 'mif1', 'msf1'])('HEIF brand %s gets its own code', (brand) => {
    expect(detectPhotoType(ftyp(brand))).toEqual({ code: 'PHOTO_HEIC_NOT_SUPPORTED' });
  });

  it.each([
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00', 'latin1')],
    ['WebP', Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1')],
    ['AVIF', ftyp('avif')],
    ['PDF', Buffer.from('%PDF-1.4\n%%EOF\n')],
    ['HTML named .jpg', Buffer.from('<html><script>x</script></html>')],
    ['TIFF', Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 0, 0, 0, 0])],
    ['empty', Buffer.alloc(0)],
    ['string', 'not a buffer'],
  ])('refuses %s', (_label, input) => {
    expect(detectPhotoType(input)).toEqual({ code: 'FILE_TYPE_NOT_ALLOWED' });
  });
});

describe('inspectPhoto (before decoding)', () => {
  it('reads PNG and JPEG dimensions, including after an EXIF segment and for progressive JPEG', () => {
    expect(inspectPhoto(png(800, 600))).toEqual({
      ok: true,
      mimeType: 'image/png',
      width: 800,
      height: 600,
    });
    expect(inspectPhoto(jpeg(1024, 768, { app1: true }))).toMatchObject({
      width: 1024,
      height: 768,
    });
    expect(inspectPhoto(jpeg(640, 480, { sof: 0xc2 }))).toMatchObject({ width: 640, height: 480 });
  });

  it('refuses a pixel bomb from the header alone', () => {
    expect(inspectPhoto(png(10_000, 10_000))).toEqual({ ok: false, code: 'IMAGE_INVALID' });
    expect(inspectPhoto(png(20_001, 1))).toEqual({ ok: false, code: 'IMAGE_INVALID' });
    expect(inspectPhoto(jpeg(65_535, 65_535))).toEqual({ ok: false, code: 'IMAGE_INVALID' });
  });

  it('accepts exactly the pixel limit', () => {
    expect(inspectPhoto(png(8000, 5000)).ok).toBe(true);
    expect(inspectPhoto(png(8000, 5001)).ok).toBe(false);
  });

  it('refuses zero dimensions and truncated or malformed headers', () => {
    expect(inspectPhoto(png(0, 10)).code).toBe('IMAGE_INVALID');
    expect(inspectPhoto(png(10, 10).subarray(0, 20)).code).toBe('IMAGE_INVALID');
    const noIhdr = png(10, 10);
    noIhdr.write('JUNK', 12, 'latin1');
    expect(inspectPhoto(noIhdr).code).toBe('IMAGE_INVALID');
    expect(inspectPhoto(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 0, 0, 0, 0, 0, 0, 0])).code).toBe(
      'IMAGE_INVALID',
    );
    const zeroLength = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(inspectPhoto(zeroLength).code).toBe('IMAGE_INVALID');
  });

  it('terminates on a JPEG made only of fill bytes', () => {
    const fill = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(100_000, 0xff)]);
    expect(inspectPhoto(fill).code).toBe('IMAGE_INVALID');
  });

  it('refuses a file over 5 MiB before looking at it', () => {
    const big = Buffer.concat([png(10, 10), Buffer.alloc(PHOTO_LIMITS.maxBytes)]);
    expect(inspectPhoto(big)).toEqual({ ok: false, code: 'FILE_TOO_LARGE' });
  });
});

describe('photo count', () => {
  it('needs 1–4 photos', () => {
    expect(photoCountError(0)).toBe('PHOTOS_REQUIRED');
    expect(photoCountError(1)).toBeNull();
    expect(photoCountError(4)).toBeNull();
    expect(photoCountError(5)).toBe('PHOTO_LIMIT');
    expect(photoCountError(Number.NaN)).toBe('PHOTOS_REQUIRED');
  });
});

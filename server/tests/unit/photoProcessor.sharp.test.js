import { deflateSync, crc32 } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  createPhotoProcessor,
  jpegMetadataMarkers,
} from '../../src/modules/donations/photoProcessor.js';
import { inspectPhoto } from '../../src/modules/donations/photoValidation.js';
import { createSharpPhotoProcessor } from '../../src/modules/donations/sharpPhotoProcessor.js';

/*
 * Real `sharp` integration (PHASE-4-PLAN §31–§33). `sharp@0.35.6` is a server dependency, so
 * these tests always run: a missing `sharp` now fails the import instead of skipping. They prove
 * what the fake-based tests cannot: real decoding, EXIF/GPS and PNG text removal, orientation,
 * colour-profile handling, corrupt-data refusal and resizing. The pixel limit is enforced before
 * decoding by `inspectPhoto` (tested without `sharp`); `limitInputPixels` repeats it inside
 * `sharp` and is not separately tested here.
 */
/** A PNG chunk with its CRC (used to plant a tEXt chunk the output must not keep). */
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A tiny valid RGB PNG with a `tEXt` chunk carrying a fake location. */
function pngWithText(width = 8, height = 8) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x80);
  for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from('Location\0lat=30.9,lon=75.8', 'latin1')),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Inspect (as the service does), then process. */
async function run(buffer) {
  const inspected = inspectPhoto(buffer);
  expect(inspected.ok).toBe(true);
  return createPhotoProcessor({ sharp })({ buffer, ...inspected });
}

describe('photo processor with real sharp', () => {
  it('builds a valid PNG fixture with a text chunk', () => {
    const png = pngWithText();
    expect(inspectPhoto(png)).toMatchObject({
      ok: true,
      mimeType: 'image/png',
      width: 8,
      height: 8,
    });
    expect(png.includes(Buffer.from('tEXt'))).toBe(true);
  });

  it('configures sharp once (no cache, one thread) and returns a working processor', async () => {
    const before = sharp.concurrency();
    try {
      const processPhoto = createSharpPhotoProcessor();
      createSharpPhotoProcessor(); // a second call must not reconfigure
      expect(sharp.concurrency()).toBe(1);
      expect(sharp.cache()).toMatchObject({ memory: { max: 0 }, items: { max: 0 } });
      const out = await processPhoto({ buffer: pngWithText() });
      expect(out.mimeType).toBe('image/jpeg');
    } finally {
      sharp.concurrency(before);
    }
  });

  it('removes EXIF including GPS from a JPEG and applies its orientation', async () => {
    const input = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#808080' },
    })
      .jpeg()
      .withExif({
        IFD0: { Make: 'FIXTURE' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '30/1 54/1 0/1' },
      })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    // Prove the input really carries the metadata, so a clean output means it was removed.
    expect(jpegMetadataMarkers(input).length).toBeGreaterThan(0);
    expect(input.includes(Buffer.from('FIXTURE'))).toBe(true);
    const inMeta = await sharp(input).metadata();
    expect(inMeta.orientation).toBe(6);
    // The GPS IFD pointer tag (0x8825), in either byte order, is in the input's EXIF.
    expect(
      inMeta.exif.includes(Buffer.from([0x88, 0x25])) ||
        inMeta.exif.includes(Buffer.from([0x25, 0x88])),
    ).toBe(true);
    const out = await run(input);
    expect(out.mimeType).toBe('image/jpeg');
    expect(jpegMetadataMarkers(out.buffer)).toEqual([]);
    expect(out.buffer.includes(Buffer.from('FIXTURE'))).toBe(false);
    const meta = await sharp(out.buffer).metadata();
    expect([meta.exif, meta.orientation]).toEqual([undefined, undefined]);
    // Orientation 6 rotates 90°: the stored photo is upright (20 × 40).
    expect([meta.width, meta.height]).toEqual([20, 40]);
  });

  it('drops PNG text chunks by re-encoding to JPEG', async () => {
    const input = pngWithText();
    expect(input.includes(Buffer.from('lat=30.9'))).toBe(true);
    const out = await run(input);
    expect(out.mimeType).toBe('image/jpeg');
    expect(out.buffer.includes(Buffer.from('lat=30.9'))).toBe(false);
    expect(jpegMetadataMarkers(out.buffer)).toEqual([]);
    expect([out.width, out.height]).toEqual([8, 8]);
  });

  it('accepts a photo with a colour profile and stores it without one', async () => {
    // Phone cameras embed ICC profiles (Display P3). The processor refuses any APP2 segment, so
    // if sharp kept the profile every such photo would be refused; this proves it does not.
    const input = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#c04020' },
    })
      .jpeg()
      .withIccProfile('p3')
      .toBuffer();
    expect(jpegMetadataMarkers(input)).toContain(0xe2);
    const out = await run(input);
    expect(jpegMetadataMarkers(out.buffer)).toEqual([]);
    expect((await sharp(out.buffer).metadata()).icc).toBeUndefined();
  });

  it('refuses a JPEG whose image data is cut short, with or without an end marker', async () => {
    const good = await sharp({
      create: {
        width: 400,
        height: 300,
        channels: 3,
        noise: { type: 'gaussian', mean: 128, sigma: 40 },
      },
    })
      .jpeg()
      .toBuffer();
    const processPhoto = createPhotoProcessor({ sharp });
    // 1. Scan data cut in half, then a proper end marker: the headers are intact, so the
    //    pre-decode check passes and only the decoder can refuse it. With `failOn: 'error'`
    //    sharp accepted this and stored a partly blank picture (PHASE-4-PLAN §32).
    const sos = good.indexOf(Buffer.from([0xff, 0xda]));
    const scanStart = sos + 2 + good.readUInt16BE(sos + 2);
    const keep = Math.floor((good.length - scanStart) / 2);
    const cutScan = Buffer.concat([good.subarray(0, scanStart + keep), Buffer.from([0xff, 0xd9])]);
    expect(inspectPhoto(cutScan).ok).toBe(true);
    await expect(processPhoto({ buffer: cutScan })).rejects.toThrow(/premature end|corrupt/i);
    // 2. Cut off with no end marker: refused (by the pre-decode check or the decoder).
    const cutFile = good.subarray(0, Math.floor(good.length * 0.6));
    await expect(processPhoto({ buffer: cutFile })).rejects.toThrow();
  });

  it('still accepts valid progressive JPEGs and transparent PNGs (strict decoding)', async () => {
    const base = {
      create: {
        width: 120,
        height: 80,
        channels: 4,
        background: { r: 10, g: 120, b: 60, alpha: 0.5 },
      },
    };
    const progressive = await sharp(base).jpeg({ progressive: true }).toBuffer();
    const transparent = await sharp(base).png().toBuffer();
    for (const input of [progressive, transparent]) {
      const out = await run(input);
      expect([out.mimeType, out.width, out.height]).toEqual(['image/jpeg', 120, 80]);
      expect(jpegMetadataMarkers(out.buffer)).toEqual([]);
    }
  });

  it('downscales a large photo to fit 2048 px without enlarging small ones', async () => {
    const big = await sharp({
      create: { width: 4000, height: 1000, channels: 3, background: '#fff' },
    })
      .jpeg()
      .toBuffer();
    const meta = await sharp((await run(big)).buffer).metadata();
    expect([meta.width, meta.height]).toEqual([2048, 512]);
    const small = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#fff' },
    })
      .jpeg()
      .toBuffer();
    const out = await run(small);
    expect([out.width, out.height]).toEqual([300, 200]);
  });
});

import { describe, expect, it, vi } from 'vitest';
import {
  PROCESSED_LIMITS,
  PhotoProcessingError,
  configureSharp,
  createPhotoProcessor,
  jpegMetadataMarkers,
} from '../../src/modules/donations/photoProcessor.js';

/*
 * The processor with a fake `sharp` (real `sharp` is tested in `photoProcessor.sharp.test.js`). The fake
 * records every call, so the tests pin the exact options, and returns a chosen output, so every
 * output check can be driven: a real decoder is replaced, not the safety checks after it.
 */

function segment(marker, payload) {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function jpeg(width, height, { markers = [] } = {}) {
  const frame = Buffer.alloc(17);
  frame[0] = 8;
  frame.writeUInt16BE(height, 1);
  frame.writeUInt16BE(width, 3);
  frame[5] = 3;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    ...markers.map((m) => segment(m, Buffer.from('Exif\0\0GPS 30.7N 76.7E', 'latin1'))),
    segment(0xc0, frame),
    segment(0xda, Buffer.alloc(10)),
    Buffer.from([0xff, 0xd9]),
  ]);
}

function png(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function fakeSharp(output, info) {
  const calls = [];
  const chain = {};
  for (const name of ['timeout', 'rotate', 'resize', 'toColourspace', 'jpeg']) {
    chain[name] = (...args) => {
      calls.push([name, ...args]);
      return chain;
    };
  }
  chain.withMetadata = () => {
    throw new Error('withMetadata must never be called');
  };
  chain.keepMetadata = chain.withMetadata;
  chain.toBuffer = async (opts) => {
    calls.push(['toBuffer', opts]);
    if (output instanceof Error) throw output;
    return { data: output, info: info ?? undefined };
  };
  const sharp = vi.fn((input, options) => {
    calls.push(['sharp', options]);
    return chain;
  });
  sharp.cache = vi.fn();
  sharp.concurrency = vi.fn();
  return { sharp, calls };
}

const input = { buffer: jpeg(4000, 3000, { markers: [0xe1] }), mimeType: 'image/jpeg' };

describe('jpegMetadataMarkers', () => {
  it('finds EXIF, XMP, IPTC and comments, and allows JFIF', () => {
    expect(jpegMetadataMarkers(jpeg(10, 10))).toEqual([]);
    expect(jpegMetadataMarkers(jpeg(10, 10, { markers: [0xe1, 0xed, 0xfe] }))).toEqual([
      0xe1, 0xed, 0xfe,
    ]);
  });

  it('treats a truncated or malformed segment as not clean', () => {
    const clean = jpeg(10, 10);
    expect(jpegMetadataMarkers(clean.subarray(0, 12))).toContain(-1);
    const broken = Buffer.from(clean);
    broken.writeUInt16BE(1, 4); // impossible APP0 length
    expect(jpegMetadataMarkers(broken)).toContain(-1);
    expect(jpegMetadataMarkers(Buffer.from([0xff, 0xd8, 0x00, 0x00, 0x00]))).toContain(-1);
  });
});

describe('createPhotoProcessor', () => {
  it('requires sharp', () => {
    expect(() => createPhotoProcessor({})).toThrow(TypeError);
  });

  it('re-encodes to a bounded sRGB JPEG with the pinned options and no metadata', async () => {
    const { sharp, calls } = fakeSharp(jpeg(2048, 1536), { width: 2048, height: 1536 });
    const result = await createPhotoProcessor({ sharp })(input);
    expect(result).toMatchObject({
      mimeType: 'image/jpeg',
      extension: 'jpg',
      width: 2048,
      height: 1536,
    });
    expect(jpegMetadataMarkers(result.buffer)).toEqual([]);
    expect(calls).toEqual([
      [
        'sharp',
        { limitInputPixels: 40_000_000, failOn: 'warning', pages: 1, sequentialRead: true },
      ],
      ['timeout', { seconds: PROCESSED_LIMITS.timeoutSeconds }],
      ['rotate'],
      ['resize', { width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }],
      ['toColourspace', 'srgb'],
      ['jpeg', { quality: 82 }],
      ['toBuffer', { resolveWithObject: true }],
    ]);
  });

  it('accepts PNG input and always outputs JPEG', async () => {
    const { sharp } = fakeSharp(jpeg(800, 600));
    const result = await createPhotoProcessor({ sharp })({ buffer: png(800, 600) });
    expect(result.mimeType).toBe('image/jpeg');
  });

  it.each([
    ['metadata left in the output', jpeg(100, 100, { markers: [0xe1] }), 'metadata_present'],
    ['XMP / IPTC left in the output', jpeg(100, 100, { markers: [0xed] }), 'metadata_present'],
    ['a PNG output', png(100, 100), 'output_invalid'],
    ['garbage output', Buffer.from('not an image'), 'output_invalid'],
    ['a non-buffer output', 'string', 'output_invalid'],
    ['an output larger than 2048 px', jpeg(4000, 100), 'output_too_large'],
  ])('refuses %s', async (_name, output, reason) => {
    const { sharp } = fakeSharp(output);
    const error = await createPhotoProcessor({ sharp })(input).catch((e) => e);
    expect(error).toBeInstanceOf(PhotoProcessingError);
    expect(error.reason).toBe(reason);
  });

  it('refuses when sharp reports other dimensions than the bytes', async () => {
    const { sharp } = fakeSharp(jpeg(100, 100), { width: 200, height: 100 });
    await expect(createPhotoProcessor({ sharp })(input)).rejects.toMatchObject({
      reason: 'output_mismatch',
    });
  });

  it('refuses invalid input without calling sharp', async () => {
    const { sharp } = fakeSharp(jpeg(10, 10));
    const process = createPhotoProcessor({ sharp });
    for (const buffer of [Buffer.from('GIF89a'), jpeg(30_000, 10), Buffer.alloc(0)]) {
      await expect(process({ buffer })).rejects.toMatchObject({ reason: 'input_invalid' });
    }
    expect(sharp).not.toHaveBeenCalled();
  });

  it('passes decoder failures and timeouts through as errors (the service maps them to 400)', async () => {
    const { sharp } = fakeSharp(new Error('Input buffer has corrupt header'));
    await expect(createPhotoProcessor({ sharp })(input)).rejects.toThrow('corrupt header');
  });

  it('error messages carry a fixed reason, never input-derived text', () => {
    expect(new PhotoProcessingError('metadata_present').message).toBe(
      'Photo processing refused: metadata_present',
    );
  });
});

describe('configureSharp', () => {
  it('turns off the cache and limits concurrency', () => {
    const { sharp } = fakeSharp(Buffer.alloc(0));
    configureSharp(sharp);
    expect(sharp.cache).toHaveBeenCalledWith(false);
    expect(sharp.concurrency).toHaveBeenCalledWith(1);
  });
});

describe('createSharpPhotoProcessor (production composition)', () => {
  it('applies the process-wide sharp settings once per sharp instance', async () => {
    const { createSharpPhotoProcessor } =
      await import('../../src/modules/donations/sharpPhotoProcessor.js');
    const fake = Object.assign(() => {}, { cache: vi.fn(), concurrency: vi.fn() });
    const first = createSharpPhotoProcessor({ sharpImpl: fake });
    const second = createSharpPhotoProcessor({ sharpImpl: fake });
    expect([fake.cache.mock.calls, fake.concurrency.mock.calls]).toEqual([[[false]], [[1]]]);
    expect([typeof first, typeof second]).toEqual(['function', 'function']);
  });
});

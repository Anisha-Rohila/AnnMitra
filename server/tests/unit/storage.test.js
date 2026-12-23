import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLOUDINARY_FOLDER,
  STORAGE_NAMESPACES,
  cloudinarySignature,
  createCloudinaryStorage,
  createDiskStorage,
  createMemoryStorage,
  createStorage,
} from '../../src/config/storage.js';
import { testConfig } from '../helpers/auth.js';

describe('cloudinarySignature', () => {
  it('matches the example in the Cloudinary documentation', () => {
    expect(
      cloudinarySignature(
        {
          eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
          public_id: 'sample_image',
          timestamp: 1315060510,
        },
        'abcd',
      ),
    ).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });

  it('never signs file, cloud_name, resource_type or api_key, and skips empty values', () => {
    const base = cloudinarySignature({ public_id: 'x', timestamp: 1 }, 's');
    expect(
      cloudinarySignature(
        {
          public_id: 'x',
          timestamp: 1,
          file: 'f',
          cloud_name: 'c',
          resource_type: 'raw',
          api_key: 'k',
          type: '',
        },
        's',
      ),
    ).toBe(base);
  });
});

describe.each([['memory', () => createMemoryStorage()]])('%s storage', (name, make) => {
  it('stores, reads and removes a file under a random key', async () => {
    const storage = make();
    const { key } = await storage.put({ buffer: Buffer.from('%PDF-1'), extension: 'pdf' });
    expect(key).toMatch(/^[a-f0-9]{48}\.pdf$/);
    expect((await storage.get(key)).toString()).toBe('%PDF-1');
    await storage.remove(key);
    await expect(storage.get(key)).rejects.toThrow();
  });
});

describe('disk storage', () => {
  let dir;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('stores, reads and removes a file, and refuses path-like keys', async () => {
    dir = await mkdtemp(join(tmpdir(), 'annmitra-uploads-'));
    const storage = createDiskStorage(dir);
    const { key } = await storage.put({ buffer: Buffer.from('png'), extension: 'png' });
    expect((await storage.get(key)).toString()).toBe('png');
    await storage.remove(key);
    await expect(storage.get(key)).rejects.toThrow();
    for (const bad of ['../.env', `${'a'.repeat(48)}.exe`, '/etc/passwd']) {
      await expect(storage.get(bad)).rejects.toThrow('Invalid storage key');
    }
  });
});

describe('Cloudinary storage', () => {
  const settings = { cloudName: 'demo', apiKey: 'key123', apiSecret: 'shh' };
  const now = () => 1_700_000_000_000;

  it('uploads a signed, authenticated raw resource and keeps the secret out of the request', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
    const storage = createCloudinaryStorage(settings, { fetch, now });
    const { key } = await storage.put({ buffer: Buffer.from('%PDF-'), extension: 'pdf' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/raw/upload');
    const form = init.body;
    expect(form.get('type')).toBe('authenticated');
    expect(form.get('public_id')).toBe(`${CLOUDINARY_FOLDER}/${key}`);
    expect(form.get('api_key')).toBe('key123');
    expect(form.get('signature')).toBe(
      cloudinarySignature(
        {
          public_id: `${CLOUDINARY_FOLDER}/${key}`,
          timestamp: 1_700_000_000,
          type: 'authenticated',
        },
        'shh',
      ),
    );
    expect([...form.values()].some((value) => value === 'shh')).toBe(false);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('downloads through a signed, expiring API request', async () => {
    const fetch = vi.fn(async () => new Response('content', { status: 200 }));
    const storage = createCloudinaryStorage(settings, { fetch, now });
    const key = `${'b'.repeat(48)}.png`;
    expect((await storage.get(key)).toString()).toBe('content');
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.pathname).toBe('/v1_1/demo/raw/download');
    expect(url.searchParams.get('expires_at')).toBe('1700000060');
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(url.searchParams.has('api_secret')).toBe(false);
    expect(url.toString()).not.toContain('shh');
    expect(url.searchParams.get('type')).toBe('authenticated');
    expect(url.searchParams.get('public_id')).toBe(`${CLOUDINARY_FOLDER}/${key}`);
    expect(url.searchParams.get('api_key')).toBe('key123');
    expect(url.searchParams.get('signature')).toBe(
      cloudinarySignature(
        {
          public_id: `${CLOUDINARY_FOLDER}/${key}`,
          timestamp: 1_700_000_000,
          type: 'authenticated',
          expires_at: 1_700_000_060,
        },
        'shh',
      ),
    );
  });

  it('deletes through a signed destroy request that also invalidates cached copies', async () => {
    const fetch = vi.fn(async () => new Response('{"result":"ok"}', { status: 200 }));
    const storage = createCloudinaryStorage(settings, { fetch, now });
    const key = `${'c'.repeat(48)}.pdf`;
    await storage.remove(key);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/raw/destroy');
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = init.body;
    expect(body).toBeInstanceOf(URLSearchParams);
    expect(body.get('public_id')).toBe(`${CLOUDINARY_FOLDER}/${key}`);
    expect(body.get('type')).toBe('authenticated');
    expect(body.get('invalidate')).toBe('true');
    expect(body.get('api_key')).toBe('key123');
    expect(body.get('signature')).toBe(
      cloudinarySignature(
        {
          public_id: `${CLOUDINARY_FOLDER}/${key}`,
          timestamp: 1_700_000_000,
          type: 'authenticated',
          invalidate: 'true',
        },
        'shh',
      ),
    );
    expect(body.toString()).not.toContain('shh');
  });

  it('turns a failed delete into an error carrying only the status', async () => {
    const fetch = vi.fn(async () => new Response('{"error":"secret echo"}', { status: 500 }));
    const storage = createCloudinaryStorage(settings, { fetch, now });
    const error = await storage.remove(`${'c'.repeat(48)}.pdf`).catch((e) => e);
    expect(error.code).toBe('CLOUDINARY_500');
    expect(error.message).not.toContain('secret echo');
  });

  it('refuses malformed keys before any request', async () => {
    const fetch = vi.fn();
    const storage = createCloudinaryStorage(settings, { fetch, now });
    for (const key of ['../x.pdf', 'a/b.pdf', '', `${'c'.repeat(48)}.exe`]) {
      await expect(storage.get(key)).rejects.toThrow();
      await expect(storage.remove(key)).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('turns a failed response into an error carrying only the status', async () => {
    const fetch = vi.fn(
      async () => new Response('{"error":{"message":"secret echo"}}', { status: 401 }),
    );
    const storage = createCloudinaryStorage(settings, { fetch, now });
    const error = await storage.put({ buffer: Buffer.from('x'), extension: 'pdf' }).catch((e) => e);
    expect(error.code).toBe('CLOUDINARY_401');
    expect(error.message).not.toContain('secret echo');
  });
});

describe('createStorage', () => {
  it('uses memory in tests and Cloudinary when configured', () => {
    expect(createStorage(testConfig()).kind).toBe('memory');
    const config = testConfig({
      CLOUDINARY_CLOUD_NAME: 'demo',
      CLOUDINARY_API_KEY: 'k',
      CLOUDINARY_API_SECRET: 's',
    });
    expect(createStorage(config).kind).toBe('cloudinary');
  });
});

describe('storage namespaces (patch 5)', () => {
  const cloudinaryEnv = {
    CLOUDINARY_CLOUD_NAME: 'demo',
    CLOUDINARY_API_KEY: 'k',
    CLOUDINARY_API_SECRET: 's',
  };
  const upload = async (storage, fetch) => {
    const { key } = await storage.put({ buffer: Buffer.from('x'), extension: 'jpg' });
    return { key, publicId: fetch.mock.calls.at(-1)[1].body.get('public_id') };
  };

  it('keeps documents in the Phase 3 folder by default (unchanged)', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
    const settings = { cloudName: 'demo', apiKey: 'k', apiSecret: 's' };
    const { key, publicId } = await upload(createCloudinaryStorage(settings, { fetch }), fetch);
    expect(publicId).toBe(`annmitra/documents/${key}`);
    expect(STORAGE_NAMESPACES.documents.cloudinaryFolder).toBe(CLOUDINARY_FOLDER);
  });

  it('puts donation photos in their own folder for upload, download and delete', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
    const config = testConfig(cloudinaryEnv);
    const storage = createCloudinaryStorage(config.cloudinary, {
      fetch,
      folder: STORAGE_NAMESPACES['donation-photos'].cloudinaryFolder,
    });
    const { key, publicId } = await upload(storage, fetch);
    expect(publicId).toBe(`annmitra/donation-photos/${key}`);
    await storage.get(key);
    expect(new URL(fetch.mock.calls.at(-1)[0]).searchParams.get('public_id')).toBe(publicId);
    await storage.remove(key);
    expect(fetch.mock.calls.at(-1)[1].body.get('public_id')).toBe(publicId);
    expect(createStorage(config, { namespace: 'donation-photos' }).kind).toBe('cloudinary');
  });

  it('keeps development donation photos apart from documents', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'annmitra-ns-'));
    try {
      const photos = createDiskStorage(join(dir, STORAGE_NAMESPACES['donation-photos'].diskSubdir));
      const documents = createDiskStorage(dir);
      const { key } = await photos.put({ buffer: Buffer.from('photo'), extension: 'jpg' });
      await expect(documents.get(key)).rejects.toThrow();
      expect((await photos.get(key)).toString()).toBe('photo');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses an unknown namespace, including prototype keys', () => {
    for (const namespace of ['photos', '__proto__', 'constructor', '']) {
      expect(() => createStorage(testConfig(), { namespace })).toThrow(/Unknown storage namespace/);
    }
    expect(createStorage(testConfig()).kind).toBe('memory');
  });
});

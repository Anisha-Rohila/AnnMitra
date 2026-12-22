import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Document storage (PHASE-3 §7, ADR-0014). Every backend has the same interface:
 *   put({ buffer, extension }) → { key }   get(key) → Buffer   remove(key) → void
 * Files are private: the API streams them to authorised users only and never hands out a
 * storage URL.
 *
 * - production: Cloudinary, `authenticated` delivery type, through its signed REST API;
 * - development without Cloudinary: files in the git-ignored `.dev-uploads/` folder;
 * - tests: an in-memory map.
 */

/** Development upload folder (git-ignored; documents can contain personal data). */
export const DEFAULT_DEV_UPLOAD_DIR = fileURLToPath(
  new URL('../../../.dev-uploads', import.meta.url),
);

/** Keys are random: 24 bytes of hex and the extension the server derived from the content. */
const KEY_PATTERN = /^[a-f0-9]{48}\.(pdf|jpg|png)$/;

/** @param {string} extension */
function newKey(extension) {
  return `${randomBytes(24).toString('hex')}.${extension}`;
}

/** @param {string} key */
function assertKey(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    throw new Error('Invalid storage key');
  }
}

/** In-memory storage for tests. `files` is exposed so tests can inspect what was stored. */
export function createMemoryStorage() {
  const files = new Map();
  return {
    kind: 'memory',
    files,
    async put({ buffer, extension }) {
      const key = newKey(extension);
      files.set(key, Buffer.from(buffer));
      return { key };
    },
    async get(key) {
      assertKey(key);
      const buffer = files.get(key);
      if (!buffer) throw new Error('Stored file not found');
      return buffer;
    },
    async remove(key) {
      assertKey(key);
      files.delete(key);
    },
  };
}

/**
 * Development storage on disk.
 * @param {string} [dir]
 */
export function createDiskStorage(dir = DEFAULT_DEV_UPLOAD_DIR) {
  return {
    kind: 'disk',
    async put({ buffer, extension }) {
      await mkdir(dir, { recursive: true });
      const key = newKey(extension);
      await writeFile(join(dir, key), buffer, { flag: 'wx' });
      return { key };
    },
    async get(key) {
      assertKey(key);
      return readFile(join(dir, key));
    },
    async remove(key) {
      assertKey(key);
      await rm(join(dir, key), { force: true });
    },
  };
}

/**
 * Cloudinary API signature: SHA-1 of the parameters sorted by name as `k=v` joined with `&`,
 * followed by the API secret (Cloudinary "Generating authentication signatures").
 * `file`, `cloud_name`, `resource_type` and `api_key` are never signed.
 * @param {Record<string, string | number>} params
 * @param {string} apiSecret
 */
export function cloudinarySignature(params, apiSecret) {
  const excluded = new Set(['file', 'cloud_name', 'resource_type', 'api_key']);
  const toSign = Object.keys(params)
    .filter((key) => !excluded.has(key) && params[key] !== undefined && params[key] !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha1')
    .update(toSign + apiSecret)
    .digest('hex');
}

/** Folder for AnnMitra documents in the Cloudinary account. */
export const CLOUDINARY_FOLDER = 'annmitra/documents';

/**
 * Storage namespaces (PHASE-4-PLAN §15.1): each has its own Cloudinary folder and development
 * sub-folder, so donation photos never share a folder with verification documents. `documents`
 * is the Phase 3 default and keeps its existing paths.
 */
export const STORAGE_NAMESPACES = Object.freeze({
  documents: { cloudinaryFolder: CLOUDINARY_FOLDER, diskSubdir: '' },
  'donation-photos': {
    cloudinaryFolder: 'annmitra/donation-photos',
    diskSubdir: 'donation-photos',
  },
});

/** @param {string} namespace */
function namespaceSettings(namespace) {
  if (!Object.hasOwn(STORAGE_NAMESPACES, namespace)) {
    throw new Error(`Unknown storage namespace: ${namespace}`);
  }
  return STORAGE_NAMESPACES[namespace];
}

/** How long a signed download request stays valid (seconds). */
const DOWNLOAD_TTL_SECONDS = 60;

/** Upper bound for one Cloudinary request, so a stalled call cannot hang an API request. */
const CLOUDINARY_TIMEOUT_MS = 30_000;

/**
 * Cloudinary storage over its REST API (no SDK, ADR-0014). Files are uploaded as `raw`
 * resources with the `authenticated` delivery type, so no public URL serves them.
 * @param {{ cloudName: string, apiKey: string, apiSecret: string }} settings
 * @param {{ fetch?: typeof fetch, now?: () => number, folder?: string }} [deps]
 */
export function createCloudinaryStorage(
  { cloudName, apiKey, apiSecret },
  { fetch: fetchImpl = fetch, now = () => Date.now(), folder = CLOUDINARY_FOLDER } = {},
) {
  const api = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/raw`;
  const publicId = (key) => `${folder}/${key}`;
  const timestamp = () => Math.floor(now() / 1000);
  const timeout = () => AbortSignal.timeout(CLOUDINARY_TIMEOUT_MS);
  const signed = (params) => ({
    ...params,
    api_key: apiKey,
    signature: cloudinarySignature(params, apiSecret),
  });

  async function check(response, action) {
    if (!response.ok) {
      // Only the status is kept: Cloudinary error bodies can echo request parameters.
      const error = new Error(`Cloudinary ${action} failed`);
      error.code = `CLOUDINARY_${response.status}`;
      throw error;
    }
    return response;
  }

  return {
    kind: 'cloudinary',
    async put({ buffer, extension }) {
      const key = newKey(extension);
      const params = signed({
        public_id: publicId(key),
        timestamp: timestamp(),
        type: 'authenticated',
      });
      const form = new FormData();
      for (const [name, value] of Object.entries(params)) form.append(name, String(value));
      form.append('file', new Blob([buffer]), key);
      await check(
        await fetchImpl(`${api}/upload`, { method: 'POST', body: form, signal: timeout() }),
        'upload',
      );
      return { key };
    },
    async get(key) {
      assertKey(key);
      const params = signed({
        public_id: publicId(key),
        timestamp: timestamp(),
        type: 'authenticated',
        expires_at: timestamp() + DOWNLOAD_TTL_SECONDS,
      });
      const query = new URLSearchParams(
        Object.entries(params).map(([name, value]) => [name, String(value)]),
      );
      const response = await check(
        await fetchImpl(`${api}/download?${query}`, { signal: timeout() }),
        'download',
      );
      return Buffer.from(await response.arrayBuffer());
    },
    async remove(key) {
      assertKey(key);
      const params = signed({
        public_id: publicId(key),
        timestamp: timestamp(),
        type: 'authenticated',
        invalidate: 'true',
      });
      const body = new URLSearchParams(
        Object.entries(params).map(([name, value]) => [name, String(value)]),
      );
      await check(
        await fetchImpl(`${api}/destroy`, { method: 'POST', body, signal: timeout() }),
        'destroy',
      );
    },
  };
}

/**
 * The storage for a validated config: Cloudinary when configured (always in production,
 * where `parseEnv` requires it), otherwise disk in development and memory in tests.
 * @param {import('./env.js').AppConfig} config
 * @param {{ namespace?: keyof typeof STORAGE_NAMESPACES }} [options] `documents` by default
 */
export function createStorage(config, { namespace = 'documents' } = {}) {
  const { cloudinaryFolder, diskSubdir } = namespaceSettings(namespace);
  if (config.cloudinary) {
    return createCloudinaryStorage(config.cloudinary, { folder: cloudinaryFolder });
  }
  if (config.isProduction) throw new Error('createStorage: Cloudinary is required in production');
  if (config.nodeEnv === 'test') return createMemoryStorage();
  return createDiskStorage(diskSubdir ? join(DEFAULT_DEV_UPLOAD_DIR, diskSubdir) : undefined);
}

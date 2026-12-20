import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '@annmitra/shared';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { FILES, api, ngoBody, signIn } from '../helpers/phase3.js';
import {
  CLOUDINARY_FOLDER,
  cloudinarySignature,
  createCloudinaryStorage,
} from '../../src/config/storage.js';

/*
 * The private document flow (PHASE-3 §7) through the real API and the real Cloudinary adapter,
 * against an in-process fake of the three Cloudinary endpoints it uses. The fake checks the
 * API key, the signature and the download expiry the way Cloudinary documents them. No network
 * is used; a live Cloudinary account has not been tested (ADR-0014 D9).
 */

const SETTINGS = Object.freeze({ cloudName: 'fake', apiKey: 'key123', apiSecret: 'secret456' });
const API = `https://api.cloudinary.com/v1_1/${SETTINGS.cloudName}/raw`;

function fakeCloudinary({ now = () => Date.now() } = {}) {
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  const calls = [];
  let failNext = 0;

  function verify(params) {
    const { signature, api_key: apiKey, ...signed } = params;
    if (apiKey !== SETTINGS.apiKey) return false;
    return signature === cloudinarySignature(signed, SETTINGS.apiSecret);
  }

  async function fetch(input, init = {}) {
    const url = new URL(input);
    const action = url.pathname.slice(new URL(API).pathname.length + 1);
    calls.push({ action, url, init });
    if (failNext > 0) {
      failNext -= 1;
      return new Response('{"error":{"message":"down"}}', { status: 500 });
    }
    if (action === 'upload') {
      const form = init.body;
      const params = {};
      let file;
      for (const [name, value] of form.entries()) {
        if (name === 'file') file = Buffer.from(await value.arrayBuffer());
        else params[name] = value;
      }
      if (!verify(params) || params.type !== 'authenticated')
        return new Response('', { status: 401 });
      files.set(params.public_id, file);
      return Response.json({ public_id: params.public_id });
    }
    if (action === 'download') {
      const params = Object.fromEntries(url.searchParams);
      if (!verify(params)) return new Response('', { status: 401 });
      if (Number(params.expires_at) <= Math.floor(now() / 1000)) {
        return new Response('', { status: 401 });
      }
      const file = files.get(params.public_id);
      return file ? new Response(file) : new Response('', { status: 404 });
    }
    if (action === 'destroy') {
      const params = Object.fromEntries(init.body);
      if (!verify(params)) return new Response('', { status: 401 });
      files.delete(params.public_id);
      return Response.json({ result: 'ok' });
    }
    return new Response('', { status: 404 });
  }

  return {
    files,
    calls,
    fetch,
    failNext: (count = 1) => {
      failNext = count;
    },
  };
}

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase3-documents-cloudinary');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

function setup() {
  const cloud = fakeCloudinary();
  const storage = createCloudinaryStorage(SETTINGS, { fetch: cloud.fetch });
  const { app } = buildTestApp({ storage });
  return { app, cloud };
}

async function ngoWithDocument(app) {
  const ngo = await signIn(app, { role: 'ngo' });
  const owner = api(app, ngo.token);
  const created = await owner.post('/organizations/me').send(ngoBody());
  expect(created.status).toBe(201);
  const uploaded = await owner.upload('/organizations/me/documents', {
    kind: 'registration_certificate',
    file: FILES.pdf,
    name: 'certificate.pdf',
  });
  expect(uploaded.status).toBe(201);
  const [doc] = uploaded.body.organization.verification.documents;
  return { ...ngo, owner, organizationId: created.body.organization.id, doc };
}

describe('private documents through the Cloudinary adapter', () => {
  it('stores the upload privately and returns the same bytes to the owner and an admin', async () => {
    const { app, cloud } = setup();
    const { owner, organizationId, doc } = await ngoWithDocument(app);
    expect(cloud.files.size).toBe(1);
    const [publicId] = cloud.files.keys();
    expect(publicId.startsWith(`${CLOUDINARY_FOLDER}/`)).toBe(true);
    expect(JSON.stringify(doc)).not.toContain(publicId.slice(CLOUDINARY_FOLDER.length + 1));

    const own = await owner.get(`/organizations/me/documents/${doc.id}`).buffer(true);
    expect(own.status).toBe(200);
    expect(Buffer.compare(own.body, FILES.pdf)).toBe(0);
    expect(own.headers['content-type']).toBe('application/pdf');
    expect(own.headers['content-disposition']).toMatch(/^attachment; filename="certificate\.pdf"/);
    expect(own.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(own.headers['x-content-type-options']).toBe('nosniff');
    expect(own.headers['cache-control']).toMatch(/no-store/);

    const admin = await signIn(app, { role: 'admin' });
    const viaAdmin = await api(app, admin.token)
      .get(`/admin/organizations/${organizationId}/documents/${doc.id}`)
      .buffer(true);
    expect(viaAdmin.status).toBe(200);
    expect(Buffer.compare(viaAdmin.body, FILES.pdf)).toBe(0);

    const downloads = cloud.calls.filter((call) => call.action === 'download');
    expect(downloads).toHaveLength(2);
    for (const { url } of downloads) {
      expect(url.searchParams.get('type')).toBe('authenticated');
      expect(url.toString()).not.toContain(SETTINGS.apiSecret);
    }
  });

  it('never reaches Cloudinary for another user, a donor, or an anonymous caller', async () => {
    const { app, cloud } = setup();
    const { organizationId, doc } = await ngoWithDocument(app);
    const otherNgo = await signIn(app, { role: 'ngo' });
    expect((await api(app, otherNgo.token).post('/organizations/me').send(ngoBody())).status).toBe(
      201,
    );
    const before = cloud.calls.length;
    expect(
      (await api(app, otherNgo.token).get(`/organizations/me/documents/${doc.id}`)).status,
    ).toBe(404);
    const donor = await signIn(app, { role: 'donor' });
    expect(
      (
        await api(app, donor.token).get(
          `/admin/organizations/${organizationId}/documents/${doc.id}`,
        )
      ).status,
    ).toBe(403);
    expect(
      (await api(app).get(`/admin/organizations/${organizationId}/documents/${doc.id}`)).status,
    ).toBe(401);
    expect(cloud.calls.length).toBe(before);
  });

  it('returns 503 STORAGE_UNAVAILABLE when Cloudinary fails a download, without leaking its body', async () => {
    const { app, cloud } = setup();
    const { owner, doc } = await ngoWithDocument(app);
    cloud.failNext();
    const res = await owner.get(`/organizations/me/documents/${doc.id}`);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe(API_ERROR_CODES.STORAGE_UNAVAILABLE);
    expect(JSON.stringify(res.body)).not.toContain('down');
  });

  it('deletes the Cloudinary file when the owner removes the document', async () => {
    const { app, cloud } = setup();
    const { owner, doc } = await ngoWithDocument(app);
    const res = await owner.delete(`/organizations/me/documents/${doc.id}`);
    expect(res.status).toBe(200);
    expect(cloud.files.size).toBe(0);
    expect(cloud.calls.at(-1).action).toBe('destroy');
    expect((await owner.get(`/organizations/me/documents/${doc.id}`)).status).toBe(404);
  });

  it('the fake rejects an expired download, so the adapter must sign a fresh expiry', async () => {
    let clock = 1_700_000_000_000;
    const cloud = fakeCloudinary({ now: () => clock });
    const storage = createCloudinaryStorage(SETTINGS, { fetch: cloud.fetch, now: () => clock });
    const { key } = await storage.put({ buffer: FILES.pdf, extension: 'pdf' });
    expect(Buffer.compare(await storage.get(key), FILES.pdf)).toBe(0);
    // A request signed at one time and replayed after its expiry is refused.
    const signedAt = clock;
    clock = signedAt + 61_000;
    const replay = cloud.calls.at(-1).url;
    expect((await cloud.fetch(replay.toString())).status).toBe(401);
    // A wrong secret is refused too.
    const forged = createCloudinaryStorage(
      { ...SETTINGS, apiSecret: 'wrong' },
      { fetch: cloud.fetch, now: () => clock },
    );
    await expect(forged.get(key)).rejects.toMatchObject({ code: 'CLOUDINARY_401' });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  MAX_DOCUMENTS,
  VALIDATION_CODES,
} from '@annmitra/shared';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import {
  FILES,
  LOCATION,
  api,
  businessBody,
  ngoBody,
  partnerBody,
  signIn,
} from '../helpers/phase3.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { Organization } from '../../src/modules/organizations/organization.model.js';
import { User } from '../../src/modules/users/user.model.js';

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase3-organizations');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

async function ngoWithOrg(app, overrides = {}) {
  const session = await signIn(app, { role: 'ngo' });
  const res = await api(app, session.token).post('/organizations/me').send(ngoBody(overrides));
  expect(res.status).toBe(201);
  return { ...session, organization: res.body.organization };
}

describe('creating an organisation', () => {
  it('creates an NGO profile with tiers from its type and links it to the owner', async () => {
    const { app } = buildTestApp();
    const { user, organization } = await ngoWithOrg(app);
    expect(organization).toMatchObject({
      type: 'ngo',
      owner: String(user._id),
      acceptsTiers: ['human'],
      location: LOCATION,
      selfPickupEnabled: false,
      verification: { status: 'unsubmitted', documents: [] },
    });
    expect(String((await User.findById(user._id)).organization)).toBe(organization.id);
    expect(await AuditLog.countDocuments({ action: 'organization.created' })).toBe(1);
  });

  it.each([
    [
      'animal shelter',
      { role: 'partner', partnerType: 'animal_shelter' },
      partnerBody(),
      'animal_shelter',
      ['animal'],
    ],
    [
      'compost partner',
      { role: 'partner', partnerType: 'compost' },
      partnerBody(),
      'compost',
      ['compost'],
    ],
    ['donor food business', { role: 'donor' }, businessBody(), 'food_business', []],
  ])('creates a %s profile', async (label, userFields, body, type, tiers) => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, userFields);
    const res = await api(app, token).post('/organizations/me').send(body);
    expect(res.status).toBe(201);
    expect(res.body.organization).toMatchObject({ type, acceptsTiers: tiers });
  });

  it('ignores a client-sent type, owner, tiers or verification state', async () => {
    const { app } = buildTestApp();
    const { user, token } = await signIn(app, { role: 'donor' });
    const other = await signIn(app, { role: 'ngo' });
    const res = await api(app, token)
      .post('/organizations/me')
      .send({
        ...businessBody(),
        type: 'ngo',
        owner: String(other.user._id),
        acceptsTiers: ['human'],
        verification: { status: 'verified' },
      });
    expect(res.status).toBe(201);
    expect(res.body.organization).toMatchObject({
      type: 'food_business',
      owner: String(user._id),
      acceptsTiers: [],
      verification: { status: 'unsubmitted' },
    });
  });

  it.each([
    [
      'missing NGO fields',
      'ngo',
      {},
      ['name', 'registrationNo', 'dailyCapacityServings'],
      VALIDATION_CODES.REQUIRED,
    ],
    [
      'NGO-only fields on a compost partner',
      'compost',
      { ...partnerBody(), dietaryAccepts: ['veg'] },
      ['dietaryAccepts'],
      VALIDATION_CODES.FIELD_NOT_ALLOWED,
    ],
    [
      'a bad FSSAI number',
      'donor',
      businessBody({ fssaiNo: '1234' }),
      ['fssaiNo'],
      VALIDATION_CODES.FSSAI_NUMBER_INVALID,
    ],
    [
      'a bad PIN code',
      'ngo',
      ngoBody({ address: { line1: 'a', city: 'b', state: 'c', postalCode: '012345' } }),
      ['address.postalCode'],
      VALIDATION_CODES.POSTAL_CODE_INVALID,
    ],
    [
      'a point outside India',
      'ngo',
      ngoBody({ location: { lat: 0, lng: 0 } }),
      ['location.lat', 'location.lng'],
      VALIDATION_CODES.LOCATION_INVALID,
    ],
    [
      'an unknown diet',
      'ngo',
      ngoBody({ dietaryAccepts: ['meat'] }),
      ['dietaryAccepts.0'],
      VALIDATION_CODES.DIET_INVALID,
    ],
  ])('refuses %s', async (label, kind, body, paths, code) => {
    const { app } = buildTestApp();
    const userFields =
      kind === 'compost' ? { role: 'partner', partnerType: 'compost' } : { role: kind };
    const { token } = await signIn(app, userFields);
    const res = await api(app, token).post('/organizations/me').send(body);
    expect(res.status).toBe(400);
    for (const path of paths) expect(res.body.error.details).toContainEqual({ path, code });
    expect(await Organization.countDocuments()).toBe(0);
  });

  it('allows one organisation per owner, also when two requests race', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'ngo' });
    const results = await Promise.all(
      Array.from({ length: 4 }, () => api(app, token).post('/organizations/me').send(ngoBody())),
    );
    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    for (const res of results.filter((r) => r.status !== 201)) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe(API_ERROR_CODES.ORGANIZATION_EXISTS);
    }
    expect(await Organization.countDocuments()).toBe(1);
  });

  it('volunteers and admins have no organisation routes', async () => {
    const { app } = buildTestApp();
    for (const role of ['volunteer', 'admin']) {
      const { token } = await signIn(app, { role });
      const res = await api(app, token).post('/organizations/me').send(ngoBody());
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(AUTH_ERROR_CODES.FORBIDDEN);
    }
  });

  it('requires a verified email to create, but not to read', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'ngo', isEmailVerified: false });
    expect((await api(app, token).get('/organizations/me')).body).toEqual({ organization: null });
    const res = await api(app, token).post('/organizations/me').send(ngoBody());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED);
  });
});

describe('updating an organisation', () => {
  it('updates fields, clears optional ones with null and audits field names', async () => {
    const { app } = buildTestApp();
    const { token } = await ngoWithOrg(app, { fssaiNo: '11111111111111' });
    const res = await api(app, token)
      .patch('/organizations/me')
      .send({ beneficiaryCount: 200, fssaiNo: null, selfPickupEnabled: true });
    expect(res.status).toBe(200);
    expect(res.body.organization).toMatchObject({
      beneficiaryCount: 200,
      fssaiNo: null,
      selfPickupEnabled: true,
    });
    const entry = await AuditLog.findOne({ action: 'organization.updated' }).lean();
    expect(entry.after).toEqual({ fields: ['beneficiaryCount', 'fssaiNo', 'selfPickupEnabled'] });
  });

  it('refuses to clear a required field', async () => {
    const { app } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    const res = await api(app, token).patch('/organizations/me').send({ name: null });
    expect(res.status).toBe(400);
  });

  it('returns 409 ORGANIZATION_REQUIRED before a profile exists', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'ngo' });
    const res = await api(app, token).patch('/organizations/me').send({ beneficiaryCount: 3 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(API_ERROR_CODES.ORGANIZATION_REQUIRED);
  });

  it('locks identity fields while pending but allows operational changes', async () => {
    const { app } = buildTestApp();
    const { token, organization } = await ngoWithOrg(app);
    await Organization.updateOne({ _id: organization.id }, { 'verification.status': 'pending' });
    const locked = await api(app, token).patch('/organizations/me').send({ name: 'Other' });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe(API_ERROR_CODES.VERIFICATION_IN_PROGRESS);
    const ok = await api(app, token).patch('/organizations/me').send({ beneficiaryCount: 999 });
    expect(ok.status).toBe(200);
    expect(ok.body.organization.verification.status).toBe('pending');
  });

  it('an identity change returns a verified organisation to unsubmitted; others do not', async () => {
    const { app } = buildTestApp();
    const { token, organization } = await ngoWithOrg(app);
    await Organization.updateOne({ _id: organization.id }, { 'verification.status': 'verified' });
    const operational = await api(app, token)
      .patch('/organizations/me')
      .send({ dietaryAccepts: ['veg', 'non_veg'] });
    expect(operational.body.organization.verification.status).toBe('verified');
    const same = await api(app, token).patch('/organizations/me').send({ name: organization.name });
    expect(same.body.organization.verification.status).toBe('verified');
    const identity = await api(app, token)
      .patch('/organizations/me')
      .send({ location: { lat: 30.7, lng: 76.7 } });
    expect(identity.body.organization.verification.status).toBe('unsubmitted');
    expect(await AuditLog.countDocuments({ action: 'verification.reset' })).toBe(1);
  });
});

describe('documents', () => {
  it('uploads a document, detects its type from content and never exposes the storage key', async () => {
    const { app, storage } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    const res = await api(app, token).upload('/organizations/me/documents', {
      kind: 'registration_certificate',
      file: FILES.png,
      name: '../../etc/passwd<script>.pdf',
    });
    expect(res.status).toBe(201);
    const [doc] = res.body.organization.verification.documents;
    expect(doc).toMatchObject({ kind: 'registration_certificate', mimeType: 'image/png' });
    expect(doc.fileName).toBe('passwdscript.png');
    expect(JSON.stringify(res.body)).not.toContain('storageKey');
    expect(storage.files.size).toBe(1);
  });

  it.each([
    [
      'HTML disguised as a PDF',
      { kind: 'other', file: FILES.html, name: 'x.pdf' },
      400,
      API_ERROR_CODES.FILE_TYPE_NOT_ALLOWED,
    ],
    [
      'an oversized file',
      { kind: 'other', file: Buffer.concat([FILES.pdf, Buffer.alloc(5 * 1024 * 1024)]) },
      400,
      API_ERROR_CODES.FILE_TOO_LARGE,
    ],
    ['no file', { kind: 'other', file: null }, 400, API_ERROR_CODES.FILE_REQUIRED],
    ['an unknown kind', { kind: 'selfie' }, 400, AUTH_ERROR_CODES.VALIDATION_ERROR],
    ['a volunteer-only kind', { kind: 'government_id' }, 400, AUTH_ERROR_CODES.VALIDATION_ERROR],
  ])('refuses %s and stores nothing', async (label, upload, status, code) => {
    const { app, storage } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    const res = await api(app, token).upload('/organizations/me/documents', upload);
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(storage.files.size).toBe(0);
  });

  it('refuses a JSON body as an upload', async () => {
    const { app } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    const res = await api(app, token).post('/organizations/me/documents').send({ kind: 'other' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(API_ERROR_CODES.FILE_REQUIRED);
  });

  it(`allows at most ${MAX_DOCUMENTS} documents, also under concurrent uploads`, async () => {
    const { app, storage } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    const results = await Promise.all(
      Array.from({ length: MAX_DOCUMENTS + 3 }, () =>
        api(app, token).upload('/organizations/me/documents', { kind: 'other' }),
      ),
    );
    const ok = results.filter((res) => res.status === 201);
    expect(ok.length).toBeLessThanOrEqual(MAX_DOCUMENTS);
    for (const res of results.filter((r) => r.status !== 201)) expect(res.status).toBe(409);
    const stored = await Organization.findOne().lean();
    expect(stored.verification.documents.length).toBe(ok.length);
    // Files of refused uploads are removed again.
    expect(storage.files.size).toBe(ok.length);
    const more = await api(app, token).upload('/organizations/me/documents', { kind: 'other' });
    if (ok.length === MAX_DOCUMENTS) {
      expect(more.body.error.code).toBe(API_ERROR_CODES.DOCUMENT_LIMIT_REACHED);
    }
  });

  it('removes the stored file when the database write fails', async () => {
    const { app, storage } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    vi.spyOn(Organization, 'updateOne').mockRejectedValueOnce(new Error('db down'));
    const res = await api(app, token).upload('/organizations/me/documents', { kind: 'other' });
    expect(res.status).toBe(500);
    expect(storage.files.size).toBe(0);
    vi.restoreAllMocks();
  });

  it('returns 503 STORAGE_UNAVAILABLE when storage fails, and changes nothing', async () => {
    const { app, storage } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    vi.spyOn(storage, 'put').mockRejectedValueOnce(new Error('down'));
    const res = await api(app, token).upload('/organizations/me/documents', { kind: 'other' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe(API_ERROR_CODES.STORAGE_UNAVAILABLE);
    expect((await Organization.findOne().lean()).verification.documents).toHaveLength(0);
  });

  it('downloads the owner’s document with safe headers; other users get 404', async () => {
    const { app } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    const up = await api(app, token).upload('/organizations/me/documents', { kind: 'other' });
    const docId = up.body.organization.verification.documents[0].id;
    const res = await api(app, token)
      .get(`/organizations/me/documents/${docId}`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body, FILES.pdf)).toBe(0);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toContain('sandbox');

    // Another NGO cannot reach it through its own (empty) organisation.
    const other = await ngoWithOrg(app);
    expect((await api(app, other.token).get(`/organizations/me/documents/${docId}`)).status).toBe(
      404,
    );
    expect((await api(app, token).get('/organizations/me/documents/not-an-id')).status).toBe(404);
  });

  it('deletes a document and its stored file', async () => {
    const { app, storage } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    const up = await api(app, token).upload('/organizations/me/documents', { kind: 'other' });
    const docId = up.body.organization.verification.documents[0].id;
    const res = await api(app, token).delete(`/organizations/me/documents/${docId}`);
    expect(res.status).toBe(200);
    expect(res.body.organization.verification.documents).toEqual([]);
    expect(storage.files.size).toBe(0);
    expect((await api(app, token).delete(`/organizations/me/documents/${docId}`)).status).toBe(404);
  });

  it('documents are locked while pending', async () => {
    const { app } = buildTestApp();
    const { token, organization } = await ngoWithOrg(app);
    await Organization.updateOne({ _id: organization.id }, { 'verification.status': 'pending' });
    const res = await api(app, token).upload('/organizations/me/documents', { kind: 'other' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(API_ERROR_CODES.VERIFICATION_IN_PROGRESS);
  });
});

describe('submitting for verification', () => {
  it('requires the type’s required documents', async () => {
    const { app } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    await api(app, token).upload('/organizations/me/documents', { kind: 'other' });
    const res = await api(app, token).post('/organizations/me/submit');
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: API_ERROR_CODES.DOCUMENTS_REQUIRED,
      details: [
        { path: 'documents.registration_certificate', code: VALIDATION_CODES.DOCUMENT_REQUIRED },
      ],
    });
  });

  it('moves to pending once; a second or concurrent submit is refused', async () => {
    const { app } = buildTestApp();
    const { token } = await ngoWithOrg(app);
    await api(app, token).upload('/organizations/me/documents', {
      kind: 'registration_certificate',
    });
    const results = await Promise.all(
      [1, 2, 3].map(() => api(app, token).post('/organizations/me/submit')),
    );
    expect(results.filter((res) => res.status === 200)).toHaveLength(1);
    for (const res of results.filter((r) => r.status !== 200)) expect(res.status).toBe(409);
    const stored = await Organization.findOne().lean();
    expect(stored.verification.status).toBe('pending');
    expect(stored.verification.submittedAt).toBeInstanceOf(Date);
    expect(await AuditLog.countDocuments({ action: 'verification.submitted' })).toBe(1);
  });
});
